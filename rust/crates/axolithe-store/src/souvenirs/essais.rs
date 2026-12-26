use std::path::PathBuf;

use serde_json::{Map, Value, json};

use super::a_retenir::{ALire, Trouve, inscrire, noter, prochain, rater};
use super::gestes::Geste;
use super::rappels::{Rappel, donner, donnes, redonner};
use super::*;
use crate::conversations::{self, Options, Raison};
use crate::corbeille::{self, Dossiers, Pourquoi};
use crate::prises::Session;
use crate::{Base, instants};

const A: &str = "11111111-1111-4111-8111-111111111111";
const B: &str = "22222222-2222-4222-8222-222222222222";
const C: &str = "33333333-3333-4333-8333-333333333333";
const D: &str = "44444444-4444-4444-8444-444444444444";
const ASSEZ: usize = 10_000;

struct Monde {
    base: Base,
    session: Session,
    projet: String,
    dossier: tempfile::TempDir,
}

fn dit(texte: &str) -> Value {
    json!({"role": "user", "content": texte})
}

fn repond(texte: &str) -> Value {
    json!({"role": "assistant", "content": texte})
}

/// Un souvenir trouvé, dit avec les mêmes mots.
fn trouve(texte: &str, ou: Ou, remplace: Option<&str>) -> Trouve {
    Trouve {
        texte: texte.into(),
        dit: format!("dit : {texte}"),
        ou,
        remplace: remplace.map(str::to_string),
    }
}

impl Monde {
    /// Un projet « Site », et la conversation A dedans ; B est hors projet.
    fn new() -> Monde {
        let dossier = tempfile::tempdir().unwrap();
        let base = Base::ouvrir(&dossier.path().join("axolithe.sqlite")).unwrap();
        let projet = projets::enregistrer(&base.tenir(), json!({"name": "Site"}).as_object().unwrap()).unwrap();
        let monde = Monde {
            base,
            session: Session::default(),
            projet: projet["id"].as_str().unwrap().into(),
            dossier,
        };
        let projet = monde.projet.clone();
        monde.ecrire_dans(A, &projet, &[dit("bonjour"), repond("bonjour")]);
        monde.ecrire_dans(B, projets::INBOX, &[dit("bonsoir"), repond("bonsoir")]);
        monde
    }

    fn historique(&self) -> PathBuf {
        self.dossier.path().join("history")
    }

    /// Comme la page qui vient de la relire : avec sa révision.
    fn ecrire_dans(&self, id: &str, projet: &str, messages: &[Value]) {
        let mut connexion = self.base.tenir();
        let revision = conversations::lire(&connexion, &self.historique(), id).map(|lue| lue["revision"].clone());
        let entree: Map<String, Value> =
            json!({"id": id, "projectId": projet, "revision": revision.unwrap_or_default(), "messages": messages})
                .as_object()
                .unwrap()
                .clone();
        conversations::enregistrer(&mut connexion, &self.historique(), &entree, &Options::default()).unwrap();
    }

    fn ecrire(&self, id: &str, messages: &[Value]) {
        self.ecrire_dans(id, projets::INBOX, messages);
    }

    fn a_lire(&self) -> Option<ALire> {
        prochain(&self.base.tenir(), "").unwrap()
    }

    /// Le dernier message de `id` a été lu : voici ce qui y a été trouvé. L'identifiant du premier.
    fn retenir(&self, id: &str, trouves: &[Trouve]) -> String {
        inscrire(&self.base.tenir(), id, 1, false, "").unwrap();
        let lu = self.a_lire().unwrap();
        assert!(noter(&mut self.base.tenir(), &lu, trouves).unwrap());
        liste(&self.base.tenir())
            .unwrap()
            .into_iter()
            .find(|un| trouves.first().is_some_and(|trouve| trouve.texte == un.texte))
            .map(|un| un.id)
            .unwrap_or_default()
    }

    fn en_service(&self) -> Vec<String> {
        let liste = liste(&self.base.tenir()).unwrap();
        liste.into_iter().map(|un| un.texte).collect()
    }

    fn donner(&self, id: &str) -> Vec<Rappel> {
        donner(&self.base.tenir(), id, ASSEZ).unwrap();
        self.donnes(id)
    }

    fn donnes(&self, id: &str) -> Vec<Rappel> {
        donnes(&self.base.tenir(), id).unwrap()
    }

    fn etapes(&self, id: &str) -> Vec<Value> {
        let connexion = self.base.tenir();
        let mut messages = conversations::messages_de(&connexion, id).unwrap();
        etapes::poser(&connexion, id, &mut messages).unwrap();
        messages
            .into_iter()
            .map(|message| message.get("etapes").cloned().unwrap_or(json!([])))
            .collect()
    }

    fn nombre(&self, table: &str) -> i64 {
        let compte = format!("SELECT COUNT(*) FROM {table}");
        self.base.tenir().query_row(&compte, [], |ligne| ligne.get(0)).unwrap()
    }

    fn jeter_et_effacer(&self, id: &str) {
        conversations::mettre_a_la_corbeille(&self.base.tenir(), id, Raison::Utilisateur, "").unwrap();
        let (historique, donnees) = (self.historique(), self.dossier.path().to_path_buf());
        let dossiers = Dossiers {
            historique: &historique,
            sorties: &donnees,
            donnees: &donnees,
        };
        let pourquoi = Pourquoi {
            raison: "user",
            evenement: "effacée",
            onglet: "",
        };
        let mut connexion = self.base.tenir();
        corbeille::effacer_conversation(&mut connexion, &self.session, &dossiers, id, &pourquoi, false)
            .unwrap()
            .unwrap();
    }
}

/// Ce qui a été donné, en court : le message qui le porte, ses mots, ceux d'avant.
fn dits(rappels: &[Rappel]) -> Vec<(Option<usize>, &str, Option<&str>)> {
    rappels
        .iter()
        .map(|rappel| (rappel.message, rappel.texte.as_str(), rappel.avant.as_deref()))
        .collect()
}

#[test]
fn un_message_se_lit_avec_ce_qui_le_precede_et_ce_qui_vaut_ici() {
    let monde = Monde::new();
    monde.retenir(A, &[trouve("Le site vouvoie.", Ou::Projet, None)]);
    let interne = json!({"role": "user", "internal": true, "content": "un avis"});
    let outil = json!({"role": "assistant", "content": "", "tool_calls": [
        {"id": "a", "type": "function", "function": {"name": "glob", "arguments": "{}"}}]});
    let rendu = json!({"role": "tool", "tool_call_id": "a", "content": "rien"});
    let mut messages = vec![dit("bonjour"), repond("bonjour")];
    messages.extend((1..5).flat_map(|n| [dit(&format!("q{n}")), repond(&format!("r{n}"))]));
    messages.extend([interne, outil, rendu, dit("le dernier")]);
    monde.ecrire(A, &messages);
    inscrire(&monde.base.tenir(), A, 1, false, "").unwrap();
    let lu = monde.a_lire().unwrap();
    assert_eq!((lu.rang, lu.projet.as_str()), (13, "Site"));
    let avant: Vec<&str> = lu.avant.iter().map(|m| m["content"].as_str().unwrap()).collect();
    assert_eq!(avant, ["q2", "r2", "q3", "r3", "q4", "r4"]);
    assert_eq!(lu.gardes.len(), 1);
    // Le plus ancien inscrit d'abord ; hors projet, ce qui est du projet ne vaut pas.
    inscrire(&monde.base.tenir(), B, 1, false, "").unwrap();
    noter(&mut monde.base.tenir(), &lu, &[]).unwrap();
    let suivant = monde.a_lire().unwrap();
    assert_eq!((suivant.conversation.as_str(), suivant.projet.as_str()), (B, ""));
    assert!(suivant.gardes.is_empty());
}

#[test]
fn ecrire_un_souvenir_ne_touche_ni_aux_messages_ni_a_la_revision() {
    let monde = Monde::new();
    let etat = |monde: &Monde| {
        let connexion = monde.base.tenir();
        let resume = conversations::resume_de(&connexion, A).unwrap().unwrap();
        (
            resume["revision"].clone(),
            resume["updatedAt"].clone(),
            conversations::messages_de(&connexion, A).unwrap(),
        )
    };
    let avant = etat(&monde);
    monde.retenir(A, &[trouve("Est végétarien.", Ou::Partout, None)]);
    assert_eq!(etat(&monde), avant);
}

#[test]
fn un_message_modifie_ou_coupe_pendant_la_question_n_ecrit_rien() {
    let monde = Monde::new();
    monde.ecrire(A, &[dit("bonjour"), repond("bonjour"), dit("je suis végétarien")]);
    inscrire(&monde.base.tenir(), A, 1, false, "").unwrap();
    let lu = monde.a_lire().unwrap();
    monde.ecrire(
        A,
        &[
            dit("bonjour"),
            repond("bonjour"),
            dit("je suis végétalien"),
            repond("oui"),
        ],
    );
    // Le nouveau message n'est à lire qu'à la fin de sa réponse.
    assert_eq!(monde.a_lire(), None);
    inscrire(&monde.base.tenir(), A, 1, false, "").unwrap();
    let trouves = [trouve("Est végétarien.", Ou::Partout, None)];
    assert!(!noter(&mut monde.base.tenir(), &lu, &trouves).unwrap());
    assert!(monde.en_service().is_empty());
    assert_eq!(monde.a_lire().unwrap().message["content"], "je suis végétalien");
}

#[test]
fn deux_echecs_et_le_message_ne_se_relit_plus() {
    let monde = Monde::new();
    inscrire(&monde.base.tenir(), A, 1, false, "").unwrap();
    let lu = monde.a_lire().unwrap();
    // La deuxième fois, ce qui avait été trouvé avant la panne est écrit.
    let trouves = [trouve("Est végétarien.", Ou::Partout, None)];
    assert!(!rater(&mut monde.base.tenir(), &lu, &trouves).unwrap());
    assert!(monde.a_lire().is_some() && monde.en_service().is_empty());
    assert!(rater(&mut monde.base.tenir(), &lu, &trouves).unwrap());
    assert!(monde.a_lire().is_none());
    assert_eq!(monde.en_service(), ["Est végétarien."]);
}

/// Un souvenir que l'utilisateur corrige, déplace ou oublie pendant la question ne se remplace pas : rien n'est écrit, et le
/// message se relit avec ce qui est vrai maintenant.
#[test]
fn un_geste_pendant_la_question_la_fait_recommencer() {
    let gestes = [
        Geste::Corriger {
            texte: "Paie 620 € de loyer.".into(),
        },
        Geste::Deplacer {
            ou: Ou::Conversation,
            projet: None,
        },
        Geste::Oublier,
    ];
    for geste in gestes {
        let monde = Monde::new();
        let ancien = monde.retenir(A, &[trouve("Paie 600 € de loyer.", Ou::Partout, None)]);
        inscrire(&monde.base.tenir(), A, 1, false, "").unwrap();
        let lu = monde.a_lire().unwrap();
        gestes::faire(&mut monde.base.tenir(), &ancien, &geste).unwrap();
        let apres = monde.en_service();
        for texte in ["Paie 650 € de loyer.", ""] {
            let trouves = [
                trouve("A un chat.", Ou::Partout, None),
                trouve(texte, Ou::Partout, Some(&ancien)),
            ];
            assert!(!noter(&mut monde.base.tenir(), &lu, &trouves).unwrap(), "{geste:?}");
            assert_eq!(monde.en_service(), apres, "{geste:?}");
        }
        let relu = monde.a_lire().unwrap();
        assert_ne!(relu.gardes, lu.gardes, "{geste:?}");
        let trouves = [trouve("A un chat.", Ou::Partout, None)];
        assert!(noter(&mut monde.base.tenir(), &relu, &trouves).unwrap());
    }
}

/// Un service en ligne ne lit que les messages auxquels il a répondu ; un modèle de la maison les lit tous.
#[test]
fn un_message_ne_part_pas_chez_un_service_qui_n_y_a_pas_repondu() {
    let monde = Monde::new();
    let lu = |dehors: &str| {
        let lu = prochain(&monde.base.tenir(), dehors).unwrap();
        lu.map(|lu| lu.conversation)
    };
    inscrire(&monde.base.tenir(), A, 1, false, "").unwrap();
    inscrire(&monde.base.tenir(), B, 1, false, "claude").unwrap();
    assert_eq!(lu("openrouter"), None);
    assert_eq!(lu("claude").as_deref(), Some(B));
    assert_eq!(lu("").as_deref(), Some(A));
    // Répondu de nouveau, ailleurs : c'est là qu'il est parti.
    inscrire(&monde.base.tenir(), B, 1, false, "openrouter").unwrap();
    assert_eq!(lu("openrouter").as_deref(), Some(B));
    assert_eq!(lu("claude"), None);
}

#[test]
fn un_sous_agent_ne_s_inscrit_pas_et_la_corbeille_attend() {
    let monde = Monde::new();
    crate::sous_agents::poser(&monde.base.tenir(), B, A, "appel").unwrap();
    inscrire(&monde.base.tenir(), B, 1, false, "").unwrap();
    assert!(monde.a_lire().is_none());
    inscrire(&monde.base.tenir(), A, 1, false, "").unwrap();
    conversations::mettre_a_la_corbeille(&monde.base.tenir(), A, Raison::Utilisateur, "").unwrap();
    assert!(monde.a_lire().is_none());
    corbeille::rendre_conversation(&mut monde.base.tenir(), &monde.session, Some(&json!(A)), "").unwrap();
    assert!(monde.a_lire().is_some());
}

#[test]
fn oublier_le_dernier_d_une_chaine_ne_ramene_aucun_des_precedents() {
    let monde = Monde::new();
    let a = monde.retenir(A, &[trouve("Deux colonnes.", Ou::Projet, None)]);
    let b = monde.retenir(A, &[trouve("Trois colonnes.", Ou::Projet, Some(&a))]);
    let c = monde.retenir(A, &[trouve("Quatre colonnes.", Ou::Projet, Some(&b))]);
    assert_eq!(monde.en_service(), ["Quatre colonnes."]);
    assert!(gestes::oublier(&mut monde.base.tenir(), &c).unwrap().oublie);
    assert!(monde.en_service().is_empty());
    assert!(!gestes::remettre(&mut monde.base.tenir(), &c).unwrap().oublie);
    assert_eq!(monde.en_service(), ["Quatre colonnes."]);
    // Effacé pour de bon 30 jours après, avec ceux qu'il avait remplacés.
    gestes::oublier(&mut monde.base.tenir(), &c).unwrap();
    let jours = |jours: i64| instants::maintenant_ms() + jours * 24 * 3_600_000;
    assert_eq!(gestes::purger(&mut monde.base.tenir(), jours(29)).unwrap(), 0);
    assert_eq!(monde.nombre("souvenirs"), 3);
    gestes::purger(&mut monde.base.tenir(), jours(31)).unwrap();
    assert_eq!(monde.nombre("souvenirs"), 0);
}

#[test]
fn tout_oublier_vide_les_trois_tables() {
    let monde = Monde::new();
    monde.retenir(
        B,
        &[
            trouve("Est végétarien.", Ou::Partout, None),
            trouve("Habite Quimper.", Ou::Partout, None),
        ],
    );
    monde.donner(A);
    inscrire(&monde.base.tenir(), A, 1, false, "").unwrap();
    for table in ["souvenirs", "rappels", "a_retenir"] {
        assert!(monde.nombre(table) > 0, "{table}");
    }
    assert_eq!(gestes::tout_oublier(&mut monde.base.tenir()).unwrap(), 2);
    for table in ["souvenirs", "rappels", "a_retenir"] {
        assert_eq!(monde.nombre(table), 0, "{table}");
    }
}

#[test]
fn au_premier_message_tout_ce_qui_vaut_ici_du_plus_ancien_au_plus_recent() {
    let monde = Monde::new();
    monde.retenir(
        B,
        &[
            trouve("Est végétarien.", Ou::Partout, None),
            trouve("Pour cette fois.", Ou::Conversation, None),
        ],
    );
    let projet = monde.projet.clone();
    let c = "33333333-3333-4333-8333-333333333333";
    monde.ecrire_dans(c, &projet, &[dit("un site")]);
    monde.retenir(c, &[trouve("Quatre colonnes.", Ou::Projet, None)]);
    assert_eq!(
        dits(&monde.donner(A)),
        [(None, "Est végétarien.", None), (None, "Quatre colonnes.", None)]
    );
    // Redemandé pour le même message : rien ne bouge.
    monde.retenir(c, &[trouve("Trois menus.", Ou::Projet, None)]);
    assert_eq!(monde.donner(A).len(), 2);
}

#[test]
fn ensuite_seulement_ce_qui_a_change_ailleurs_dit_une_fois() {
    let monde = Monde::new();
    let court = monde.retenir(B, &[trouve("Préfère court.", Ou::Partout, None)]);
    monde.donner(A);
    let mut messages = vec![dit("bonjour"), repond("bonjour")];
    let suite = |monde: &Monde, messages: &mut Vec<Value>, texte: &str| {
        messages.push(dit(texte));
        monde.ecrire(A, messages);
        let donnes = monde.donner(A);
        messages.push(repond("oui"));
        monde.ecrire(A, messages);
        donnes
    };
    // Rien n'a changé : rien n'est dit.
    assert_eq!(suite(&monde, &mut messages, "un").len(), 1);
    // Remplacé dans une autre conversation, un neuf ailleurs, un autre dit ici même.
    monde.retenir(
        B,
        &[
            trouve("Préfère long.", Ou::Partout, Some(&court)),
            trouve("Habite Quimper.", Ou::Partout, None),
        ],
    );
    monde.retenir(A, &[trouve("Vouvoyer.", Ou::Projet, None)]);
    let donnes = suite(&monde, &mut messages, "deux");
    let attendu = [
        (None, "Préfère court.", None),
        (Some(2), "Préfère long.", Some("Préfère court.")),
        (Some(2), "Habite Quimper.", None),
    ];
    assert_eq!(dits(&donnes), attendu);
    // Dit une fois.
    assert_eq!(dits(&suite(&monde, &mut messages, "trois")), attendu);
    // Ce qui a été dit ici, corrigé à la main ailleurs : ici aussi, il a changé.
    let vouvoyer = liste(&monde.base.tenir())
        .unwrap()
        .into_iter()
        .find(|un| un.texte == "Vouvoyer.")
        .unwrap();
    gestes::corriger(&mut monde.base.tenir(), &vouvoyer.id, "  Tutoyer. ").unwrap();
    let donnes = suite(&monde, &mut messages, "quatre");
    assert_eq!(dits(&donnes)[3..], [(Some(4), "Tutoyer.", Some("Vouvoyer."))]);
    assert_eq!(suite(&monde, &mut messages, "cinq").len(), 4);
}

#[test]
fn une_conversation_d_avant_la_memoire_recoit_tout_avec_son_prochain_message() {
    let monde = Monde::new();
    monde.retenir(B, &[trouve("Est végétarien.", Ou::Partout, None)]);
    monde.ecrire(A, &[dit("bonjour"), repond("bonjour"), dit("un repas ?")]);
    assert_eq!(dits(&monde.donner(A)), [(Some(1), "Est végétarien.", None)]);
}

#[test]
fn le_debut_tient_dans_sa_place_les_plus_recents_d_abord_et_le_reste_ne_revient_pas() {
    let monde = Monde::new();
    let lettres = ["aaaaaaa", "bbbbbbb", "ccccccc"];
    for texte in lettres {
        monde.retenir(B, &[trouve(texte, Ou::Partout, None)]);
        std::thread::sleep(std::time::Duration::from_millis(2));
    }
    // Deux lignes de 7 lettres, leur puce et leur retour.
    donner(&monde.base.tenir(), A, 20).unwrap();
    assert_eq!(
        dits(&monde.donnes(A)),
        [(None, "bbbbbbb", None), (None, "ccccccc", None)]
    );
    monde.retenir(B, &[trouve("ddddddd", Ou::Partout, None)]);
    monde.ecrire(A, &[dit("bonjour"), repond("bonjour"), dit("encore")]);
    donner(&monde.base.tenir(), A, 20).unwrap();
    assert_eq!(dits(&monde.donnes(A))[2..], [(Some(1), "ddddddd", None)]);
}

#[test]
fn oublie_ou_deplace_il_sort_des_conversations_ou_il_ne_vaut_plus() {
    let monde = Monde::new();
    let a = monde.retenir(B, &[trouve("Deux.", Ou::Partout, None)]);
    let vert = monde.retenir(B, &[trouve("Vert.", Ou::Partout, None)]);
    monde.donner(A);
    // Remplacé : ce que le modèle a lu ne bouge pas.
    let b = monde.retenir(B, &[trouve("Trois.", Ou::Partout, Some(&a))]);
    assert_eq!(monde.donnes(A).len(), 2);
    let projet = monde.projet.clone();
    let deplace = gestes::deplacer(&mut monde.base.tenir(), &vert, Ou::Projet, Some(&projet)).unwrap();
    assert_eq!(deplace.projet, Some(projet));
    // Il y vaut encore : il reste où le modèle l'a lu.
    assert_eq!(monde.donnes(A).len(), 2);
    assert!(monde.donnes(A).iter().all(|rappel| rappel.ou == Ou::Partout));
    gestes::deplacer(&mut monde.base.tenir(), &vert, Ou::Conversation, None).unwrap();
    assert_eq!(dits(&monde.donnes(A)), [(None, "Deux.", None)]);
    // Oublié, il emporte ce qui avait été lu de lui sous d'autres mots.
    gestes::oublier(&mut monde.base.tenir(), &b).unwrap();
    assert!(monde.donnes(A).is_empty());
    // Hors d'un projet, « ce projet » n'est nulle part.
    let refus = gestes::deplacer(&mut monde.base.tenir(), &vert, Ou::Projet, None).unwrap_err();
    assert_eq!(refus.code, Code::ProjetInvalide);
}

#[test]
fn apres_un_allegement_tout_est_redit_au_debut_une_consigne_d_ici_comprise() {
    let monde = Monde::new();
    monde.retenir(A, &[trouve("En anglais ici.", Ou::Conversation, None)]);
    monde.retenir(B, &[trouve("Est végétarien.", Ou::Partout, None)]);
    monde.ecrire(A, &[dit("bonjour"), repond("bonjour"), dit("un repas ?")]);
    assert_eq!(monde.donner(A).len(), 1);
    assert!(redonner(&monde.base.tenir(), A, ASSEZ).unwrap());
    let attendu = [(None, "En anglais ici.", None), (None, "Est végétarien.", None)];
    assert_eq!(dits(&monde.donnes(A)), attendu);
    // Rien de neuf : rien ne bouge.
    assert!(!redonner(&monde.base.tenir(), A, ASSEZ).unwrap());
    monde.ecrire(
        A,
        &[
            dit("bonjour"),
            repond("bonjour"),
            dit("un repas ?"),
            repond("oui"),
            dit("merci"),
        ],
    );
    assert_eq!(dits(&monde.donner(A)), attendu);
}

/// Élargi avec les mêmes mots : la réflexion dit « Changé » sans ceux d'avant, et une conversation qui les a lus ne les relit pas.
#[test]
fn un_souvenir_elargi_garde_ses_mots() {
    let monde = Monde::new();
    let ancien = monde.retenir(A, &[trouve("Réponds court.", Ou::Projet, None)]);
    for id in [C, D] {
        monde.ecrire_dans(id, &monde.projet, &[dit("bonjour"), repond("bonjour")]);
    }
    assert_eq!(monde.donner(C).len(), 1);
    monde.retenir(D, &[trouve("Réponds court.", Ou::Partout, Some(&ancien))]);
    let etape = &monde.etapes(D)[1][0];
    assert_eq!(
        (&etape["fait"], &etape["avant"], &etape["souvenir"]["ou"]),
        (&json!("change"), &Value::Null, &json!("partout"))
    );
    monde.ecrire_dans(C, &monde.projet, &[dit("bonjour"), repond("bonjour"), dit("merci")]);
    assert_eq!(monde.donner(C).len(), 1);
}

#[test]
fn les_etapes_se_posent_en_tete_et_en_queue_de_la_reponse_et_ne_se_gardent_jamais() {
    let monde = Monde::new();
    let ancien = monde.retenir(B, &[trouve("Trois colonnes.", Ou::Partout, None)]);
    monde.donner(A);
    let pense = json!({"genre": "pense", "ms": 5, "resume": "voyons"});
    let messages = [
        dit("bonjour"),
        json!({"role": "assistant", "content": "", "etapes": [pense], "tool_calls": [
            {"id": "a", "type": "function", "function": {"name": "glob", "arguments": "{}"}}]}),
        json!({"role": "tool", "tool_call_id": "a", "content": "rien"}),
        repond("voilà"),
    ];
    monde.ecrire(A, &messages);
    monde.retenir(
        A,
        &[
            trouve("Quatre colonnes.", Ou::Projet, Some(&ancien)),
            trouve("Vouvoyer.", Ou::Projet, None),
        ],
    );
    let etapes = monde.etapes(A);
    assert_eq!(
        etapes[1],
        json!([
            {"genre": "rappelle", "ms": 0, "resume": "1 souvenir",
             "souvenirs": [{"id": ancien, "texte": "Trois colonnes.", "ou": "partout"}]},
            pense,
        ])
    );
    let faits: Vec<_> = etapes[3]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| {
            (
                e["fait"].as_str().unwrap(),
                e["resume"].as_str().unwrap(),
                e["avant"].as_str(),
            )
        })
        .collect();
    assert_eq!(
        faits,
        [
            ("change", "Quatre colonnes.", Some("Trois colonnes.")),
            ("retenu", "Vouvoyer.", None)
        ]
    );
    let souvenir = &etapes[3][1]["souvenir"];
    assert_eq!(souvenir["projet"], json!(monde.projet));
    assert_eq!(souvenir["conversation"], json!(A));
    assert_eq!(souvenir["dit"], "dit : Vouvoyer.");
    // La page rend la conversation avec ces étapes : aucune n'est écrite.
    let mut montres = messages.to_vec();
    for (message, etapes) in montres.iter_mut().zip(&etapes) {
        if message["role"] == "assistant" {
            message["etapes"] = etapes.clone();
        }
    }
    monde.ecrire(A, &montres);
    let gardes = conversations::messages_de(&monde.base.tenir(), A).unwrap();
    assert_eq!(gardes[1]["etapes"], json!([pense]));
    assert!(gardes[3].get("etapes").is_none());
    assert_eq!(monde.etapes(A), etapes);
}

#[test]
fn un_oubli_demande_se_montre_dans_sa_reponse_meme_remis() {
    let monde = Monde::new();
    let vieux = monde.retenir(B, &[trouve("Est végétarien.", Ou::Partout, None)]);
    monde.retenir(A, &[trouve("", Ou::Partout, Some(&vieux))]);
    assert!(monde.en_service().is_empty());
    let oubli = |monde: &Monde| {
        let etape = monde.etapes(A)[1][0].clone();
        (etape["fait"].clone(), etape["souvenir"]["oublie"].clone())
    };
    assert_eq!(oubli(&monde), (json!("oublie"), json!(true)));
    let touchees = etapes::touchees(&monde.base.tenir(), &vieux).unwrap();
    assert_eq!(touchees, [(A.to_string(), 0), (B.to_string(), 0)]);
    gestes::remettre(&mut monde.base.tenir(), &vieux).unwrap();
    assert_eq!(oubli(&monde), (json!("oublie"), json!(false)));
}

#[test]
fn coupee_ou_decalee_une_conversation_garde_chaque_chose_a_son_message() {
    let monde = Monde::new();
    monde.retenir(B, &[trouve("Un.", Ou::Partout, None)]);
    monde.donner(A);
    let mut messages = vec![dit("bonjour"), repond("bonjour"), dit("deux")];
    monde.ecrire(A, &messages);
    monde.retenir(B, &[trouve("Deux.", Ou::Partout, None)]);
    assert_eq!(monde.donner(A).len(), 2);
    monde.retenir(A, &[trouve("Trois.", Ou::Partout, None)]);
    // Une note d'Axolithe se glisse avant le message resté sans réponse : son rang change, ce qui est à lui le suit.
    messages.insert(2, json!({"role": "user", "internal": true, "content": "une note"}));
    messages.push(repond("oui"));
    monde.ecrire(A, &messages);
    assert_eq!(dits(&monde.donnes(A)), [(None, "Un.", None), (Some(1), "Deux.", None)]);
    assert_eq!(monde.etapes(A)[4][1]["resume"], "Trois.");
    // « Régénérer » : le message reste, ce qui est à lui aussi.
    monde.ecrire(A, &messages[..4]);
    assert_eq!(monde.donnes(A).len(), 2);
    // « Modifier » : ce qu'il portait s'en va, et ce qui en avait été retenu, même pour partout.
    messages[3] = dit("autre chose");
    monde.ecrire(A, &messages);
    assert_eq!(dits(&monde.donnes(A)), [(None, "Un.", None)]);
    assert_eq!(monde.etapes(A)[4], json!([]));
    assert_eq!(monde.en_service().len(), 2);
    // Le premier modifié : elle recommence.
    messages[0] = dit("bonsoir");
    monde.ecrire(A, &messages[..2]);
    assert!(monde.donnes(A).is_empty());
}

#[test]
fn un_projet_supprime_laisse_ses_souvenirs_a_leurs_conversations() {
    let monde = Monde::new();
    monde.retenir(A, &[trouve("Quatre colonnes.", Ou::Projet, None)]);
    let c = "33333333-3333-4333-8333-333333333333";
    let projet = monde.projet.clone();
    monde.ecrire_dans(c, &projet, &[dit("un site"), repond("oui")]);
    monde.donner(c);
    assert_eq!(monde.donnes(c).len(), 1);
    conversations::mettre_a_la_corbeille(&monde.base.tenir(), A, Raison::Utilisateur, "").unwrap();
    let jete = liste(&monde.base.tenir()).unwrap().remove(0);
    assert_eq!((jete.conversation, jete.titre), (None, None));
    corbeille::supprimer_projet(&mut monde.base.tenir(), &monde.session, &projet, "").unwrap();
    assert!(monde.donnes(c).is_empty());
    corbeille::rendre_conversation(&mut monde.base.tenir(), &monde.session, Some(&json!(A)), "").unwrap();
    let rendu = ici(&monde.base.tenir(), A).unwrap().remove(0);
    assert_eq!((rendu.ou, rendu.projet.as_deref()), (Ou::Conversation, Some("inbox")));
    assert_eq!(rendu.conversation.as_deref(), Some(A));
    monde.jeter_et_effacer(A);
    assert_eq!(monde.nombre("souvenirs"), 0);
}

#[test]
fn les_phrases_trop_longues_et_les_inconnus_sont_refuses() {
    let monde = Monde::new();
    let id = monde.retenir(A, &[trouve("Vouvoyer.", Ou::Projet, None)]);
    for texte in ["  ".to_string(), "é".repeat(TEXTE_MAX + 1)] {
        let refus = gestes::corriger(&mut monde.base.tenir(), &id, &texte).unwrap_err();
        assert_eq!(refus.code, Code::SouvenirTexteInvalide);
    }
    assert!(gestes::corriger(&mut monde.base.tenir(), &id, &"é".repeat(TEXTE_MAX)).is_ok());
    let inconnu = gestes::oublier(&mut monde.base.tenir(), "x").unwrap_err();
    assert_eq!(inconnu.code, Code::SouvenirIntrouvable);
}

/// Combien de fois `mots` est encore écrit dans les fichiers de la base, journal compris.
fn traces(monde: &Monde, mots: &str) -> usize {
    let fichiers = std::fs::read_dir(monde.dossier.path()).unwrap().flatten();
    fichiers
        .filter_map(|fichier| std::fs::read(fichier.path()).ok())
        .map(|octets| {
            octets
                .windows(mots.len())
                .filter(|bout| *bout == mots.as_bytes())
                .count()
        })
        .sum()
}

#[test]
fn efface_pour_de_bon_il_n_en_reste_rien_dans_les_fichiers() {
    let monde = Monde::new();
    let id = monde.retenir(B, &[trouve("Zanzibar", Ou::Partout, None)]);
    monde.donner(A);
    assert!(traces(&monde, "Zanzibar") > 0);
    gestes::tout_oublier(&mut monde.base.tenir()).unwrap();
    assert_eq!(traces(&monde, "Zanzibar"), 0, "{id}");
    // Une conversation, ses messages et ses passages dans l'index.
    monde.ecrire(C, &[dit("Kilimandjaro"), repond("Le Kilimandjaro ?")]);
    assert!(traces(&monde, "Kilimandjaro") > 0);
    monde.jeter_et_effacer(C);
    assert_eq!(traces(&monde, "Kilimandjaro") + traces(&monde, "kilimandjaro"), 0);
}

/// Le message qui l'avait dit n'est plus là : rien n'en reste. Celui qu'il avait remplacé, dit dans un message toujours là,
/// revient en service, et la conversation le reçoit comme les autres.
#[test]
fn un_souvenir_dont_le_message_est_modifie_part_et_celui_qu_il_remplacait_revient() {
    let monde = Monde::new();
    let debut = [dit("bonsoir"), repond("bonsoir")];
    monde.ecrire(B, &[&debut[..], &[dit("réponds en anglais"), repond("oui")]].concat());
    monde.retenir(B, &[trouve("Répondre en anglais.", Ou::Partout, None)]);
    monde.ecrire(B, &[&debut[..], &[dit("autre chose")]].concat());
    assert!(monde.donner(B).is_empty() && monde.en_service().is_empty());

    let ancien = monde.retenir(A, &[trouve("Aime le vert.", Ou::Partout, None)]);
    for (rang, texte) in ["Aime le bleu.", "Aime le rouge."].into_iter().enumerate() {
        let vieux = monde.en_service();
        assert_eq!(vieux.len(), 1);
        let id = liste(&monde.base.tenir()).unwrap()[0].id.clone();
        let dits: Vec<Value> = (0..=rang)
            .flat_map(|n| [dit(&format!("en fait {n}")), repond("oui")])
            .collect();
        monde.ecrire(B, &[&debut[..], &dits[..]].concat());
        monde.retenir(B, &[trouve(texte, Ou::Partout, Some(&id))]);
    }
    assert_eq!(monde.en_service(), ["Aime le rouge."]);
    // Le dernier message seul : celui d'avant revient.
    monde.ecrire(
        B,
        &[&debut[..], &[dit("en fait 0"), repond("oui"), dit("non")]].concat(),
    );
    assert_eq!(monde.en_service(), ["Aime le bleu."]);
    // Puis l'autre : le tout premier, venu d'une autre conversation. Avec la chaîne entière d'un coup, pareil.
    monde.ecrire(B, &[&debut[..], &[dit("rien")]].concat());
    assert_eq!(monde.en_service(), ["Aime le vert."]);
    assert_eq!(dits(&monde.donner(B)), [(Some(1), "Aime le vert.", None)]);
    assert_eq!(liste(&monde.base.tenir()).unwrap()[0].id, ancien);
}

/// « Oublie ça », dit dans un message modifié depuis, reste fait. « Régénérer » garde le message, donc ses souvenirs.
#[test]
fn un_oubli_demande_dans_un_message_parti_reste_fait_et_regenerer_ne_retire_aucun_souvenir() {
    let monde = Monde::new();
    let debut = [dit("bonsoir"), repond("bonsoir")];
    let id = monde.retenir(B, &[trouve("Aime le vert.", Ou::Partout, None)]);
    monde.ecrire(B, &[&debut[..], &[dit("oublie ça"), repond("oui")]].concat());
    inscrire(&monde.base.tenir(), B, 1, false, "").unwrap();
    let lu = monde.a_lire().unwrap();
    let oubli = trouve("", Ou::Partout, Some(&id));
    assert!(noter(&mut monde.base.tenir(), &lu, &[oubli]).unwrap());
    assert!(monde.en_service().is_empty());
    monde.ecrire(B, &[&debut[..], &[dit("autre chose")]].concat());
    assert!(monde.en_service().is_empty());

    monde.ecrire(A, &[dit("je suis végétarien"), repond("noté")]);
    monde.retenir(A, &[trouve("Est végétarien.", Ou::Partout, None)]);
    monde.ecrire(A, &[dit("je suis végétarien")]);
    monde.ecrire(A, &[dit("je suis végétarien"), repond("très bien")]);
    assert_eq!(monde.en_service(), ["Est végétarien."]);
}

/// Corrigé à la main, lu avec un message, puis ce message modifié : la correction se redit avec le nouveau.
#[test]
fn une_correction_lue_avec_un_message_modifie_se_redit() {
    let monde = Monde::new();
    let id = monde.retenir(B, &[trouve("Vouvoyer.", Ou::Partout, None)]);
    gestes::corriger(&mut monde.base.tenir(), &id, "Tutoyer.").unwrap();
    let debut = [dit("bonsoir"), repond("bonsoir")];
    let attendu = [(Some(1), "Tutoyer.", Some("Vouvoyer."))];
    for mots in ["un", "deux", "trois"] {
        monde.ecrire(B, &[&debut[..], &[dit(mots)]].concat());
        assert_eq!(dits(&monde.donner(B)), attendu, "{mots}");
    }
    // Gardé, il ne se redit pas.
    monde.ecrire(B, &[&debut[..], &[dit("trois"), repond("oui"), dit("quatre")]].concat());
    assert_eq!(dits(&monde.donner(B)), attendu);
}

#[test]
fn une_conversation_deplacee_ne_garde_rien_de_l_ancien_projet() {
    let monde = Monde::new();
    monde.ecrire_dans(C, &monde.projet, &[dit("un site"), repond("oui")]);
    monde.retenir(
        C,
        &[
            trouve("Quatre colonnes.", Ou::Projet, None),
            trouve("Est végétarien.", Ou::Partout, None),
        ],
    );
    assert_eq!(monde.donner(A).len(), 2);
    let deplacer = |projet: &str| {
        corbeille::deplacer(&mut monde.base.tenir(), &monde.session, &json!(A), &json!(projet), "").unwrap();
        monde.donnes(A)
    };
    // Vers le même projet, rien ne bouge.
    assert_eq!(deplacer(&monde.projet).len(), 2);
    assert_eq!(dits(&deplacer(projets::INBOX)), [(None, "Est végétarien.", None)]);
}

/// Deux messages partis avant que la réponse commence : elle porte ce qui tient aux deux, à la réouverture comme sur le fil.
#[test]
fn une_reponse_a_deux_messages_porte_ce_qui_tient_aux_deux() {
    let monde = Monde::new();
    monde.retenir(B, &[trouve("Un.", Ou::Partout, None)]);
    let mut messages = vec![dit("bonjour")];
    monde.ecrire(C, &messages);
    monde.donner(C);
    monde.retenir(C, &[trouve("Vouvoyer.", Ou::Partout, None)]);
    monde.retenir(B, &[trouve("Deux.", Ou::Partout, None)]);
    messages.push(dit("encore"));
    monde.ecrire(C, &messages);
    monde.donner(C);
    messages.push(repond("oui"));
    monde.ecrire(C, &messages);
    monde.retenir(C, &[trouve("Court.", Ou::Partout, None)]);
    let etapes = &monde.etapes(C)[2];
    assert_eq!(etapes.as_array().unwrap().len(), 3, "{etapes}");
    assert_eq!(etapes[0]["resume"], "2 souvenirs");
    let retenus = json!([etapes[1], etapes[2]]);
    assert_eq!(
        (&etapes[1]["resume"], &etapes[2]["resume"]),
        (&json!("Vouvoyer."), &json!("Court."))
    );
    let connexion = monde.base.tenir();
    let dites = etapes::dites(&connexion, vec![(C.into(), 0), (C.into(), 1)]).unwrap();
    assert_eq!(dites, [json!({"conversation": C, "rang": 1, "etapes": retenus})]);
    let derniere = etapes::de_la_derniere_reponse(&connexion, C).unwrap();
    assert_eq!(
        (derniere.rappelle.as_ref(), json!(derniere.retient)),
        (Some(&etapes[0]), retenus)
    );
}

/// Remplacé, un souvenir ne sert plus : sa réponse le dit, et aucun geste ne s'y fait ; le nouveau, lui, les garde tous.
#[test]
fn un_souvenir_remplace_le_dit_et_refuse_les_gestes() {
    let monde = Monde::new();
    let ancien = monde.retenir(A, &[trouve("Vouvoyer.", Ou::Partout, None)]);
    assert!(monde.etapes(A)[1][0]["souvenir"].get("remplace").is_none());
    let neuf = monde.retenir(B, &[trouve("Tutoyer.", Ou::Partout, Some(&ancien))]);
    assert_eq!(monde.etapes(A)[1][0]["souvenir"]["remplace"], json!(true));
    let change = monde.etapes(B)[1][0].clone();
    assert_eq!(
        (&change["fait"], change["souvenir"].get("remplace")),
        (&json!("change"), None)
    );
    // Le fil redit la réponse où il avait été retenu.
    let connexion = monde.base.tenir();
    let touchees = etapes::touchees(&connexion, &ancien).unwrap();
    let dites = etapes::dites(&connexion, touchees).unwrap();
    assert_eq!(dites[0]["conversation"], A);
    assert_eq!(dites[0]["etapes"][0]["souvenir"]["remplace"], json!(true));
    drop(connexion);
    let texte = "Vousoyer.".to_string();
    for geste in [
        Geste::Corriger { texte },
        Geste::Deplacer {
            ou: Ou::Conversation,
            projet: None,
        },
        Geste::Oublier,
        Geste::Remettre,
    ] {
        let refus = gestes::faire(&mut monde.base.tenir(), &ancien, &geste).unwrap_err();
        assert_eq!(refus.code, Code::SouvenirRemplace);
        gestes::faire(&mut monde.base.tenir(), &neuf, &geste).unwrap();
    }
}
