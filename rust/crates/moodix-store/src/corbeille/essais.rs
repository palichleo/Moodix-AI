//! Des suites d'actions au hasard (graine fixe) sur trois projets et quatre conversations, depuis deux fenêtres : après
//! chacune, rien n'est perdu, rien n'est doublé. Une suite qui rate est raccourcie avant d'être dite.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fmt::Debug;
use std::fs;

use super::*;
use crate::conversations::{Options, Raison};
use crate::projets::INBOX;
use crate::{Base, sous_agents};

const CONVERSATIONS: usize = 4;
const FENETRES: usize = 2;
const SUITES: u64 = 32;
const ACTIONS: usize = 45;

/// Une action : ses nombres désignent une fenêtre, une conversation, un projet, une prise, ramenés à ce qui existe.
#[derive(Debug, Clone, Copy)]
enum Action {
    CreerProjet,
    RenommerProjet(usize),
    SupprimerProjet(usize),
    /// La fenêtre lit la conversation.
    Ouvrir(usize, usize),
    /// La fenêtre y ajoute un message et l'enregistre, à la révision et dans le projet qu'elle connaît.
    Ecrire(usize, usize),
    Renommer(usize),
    Deplacer(usize, usize),
    Supprimer(usize),
    ToutSupprimer,
    Restaurer(usize),
    Effacer(usize),
    LancerUnSousAgent(usize),
    Prise(usize),
    SupprimerPrise(usize),
    RestaurerPrise(usize),
    EffacerPrise(usize),
}

/// Des nombres au hasard, toujours les mêmes pour une graine (xorshift).
struct Hasard(u64);

impl Hasard {
    fn sous(&mut self, borne: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % borne as u64) as usize
    }

    fn action(&mut self) -> Action {
        let (a, b) = (self.sous(60), self.sous(60));
        match self.sous(30) {
            0 | 1 => Action::CreerProjet,
            2 => Action::RenommerProjet(a),
            3 | 4 => Action::SupprimerProjet(a),
            5..=7 => Action::Ouvrir(a, b),
            8..=12 => Action::Ecrire(a, b),
            13 => Action::Renommer(a),
            14..=16 => Action::Deplacer(a, b),
            17 | 18 => Action::Supprimer(a),
            19 => Action::ToutSupprimer,
            20 | 21 => Action::Restaurer(a),
            22 => Action::Effacer(a),
            23 => Action::LancerUnSousAgent(a),
            24..=26 => Action::Prise(a),
            27 => Action::SupprimerPrise(a),
            28 => Action::RestaurerPrise(a),
            _ => Action::EffacerPrise(a),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Place {
    Vivante,
    Corbeille,
}

/// Ce qu'une fenêtre tient d'une conversation.
#[derive(Clone, Default)]
struct Tenue {
    messages: Vec<Value>,
    revision: Option<i64>,
    projet: String,
}

/// Ce qui doit être vrai, tenu à part de la base.
struct Monde {
    base: Base,
    session: Session,
    projets: Vec<String>,
    places: BTreeMap<String, Place>,
    messages: HashMap<String, Vec<Value>>,
    noms: HashMap<String, String>,
    enfants: HashMap<String, Vec<String>>,
    fenetres: Vec<HashMap<String, Tenue>>,
    /// Chaque prise pas encore effacée : son fichier, sa conversation, son lot dans la corbeille des prises.
    prises: BTreeMap<String, (String, Option<String>)>,
    suivant: u32,
    // Effacé après tout le reste : la base doit être fermée (Windows refuse sinon).
    dossier: tempfile::TempDir,
}

fn conversation(rang: usize) -> String {
    format!("11111111-2222-4333-8444-{:012}", rang % CONVERSATIONS)
}

fn choisi<T>(liste: &[T], rang: usize) -> Option<&T> {
    (!liste.is_empty()).then(|| &liste[rang % liste.len()])
}

impl Monde {
    fn new() -> Monde {
        let dossier = tempfile::tempdir().unwrap();
        fs::create_dir_all(dossier.path().join("output").join("image")).unwrap();
        let base = Base::ouvrir(&dossier.path().join("moodix.sqlite")).unwrap();
        // (Rien à garder d'une coupure de courant : l'essai n'attend pas le disque à chaque action.)
        base.tenir().execute_batch("PRAGMA synchronous = OFF").unwrap();
        Monde {
            base,
            session: Session::default(),
            projets: vec![INBOX.into()],
            places: BTreeMap::new(),
            messages: HashMap::new(),
            noms: HashMap::new(),
            enfants: HashMap::new(),
            fenetres: vec![HashMap::new(); FENETRES],
            prises: BTreeMap::new(),
            suivant: 0,
            dossier,
        }
    }

    fn numero(&mut self) -> u32 {
        self.suivant += 1;
        self.suivant
    }

    fn historique(&self) -> std::path::PathBuf {
        self.dossier.path().join("history")
    }

    fn enregistrer(&self, entree: &Value) -> Result<Value, Probleme> {
        let options = Options {
            exiger_projet: true,
            ..Options::default()
        };
        super::enregistrer(
            &mut self.base.tenir(),
            &self.session,
            &self.historique(),
            entree.as_object().unwrap(),
            &options,
        )
    }

    fn ouvrir(&mut self, fenetre: usize, id: &str) {
        if self.places.get(id) != Some(&Place::Vivante) {
            return;
        }
        let lue = conversations::lire(&self.base.tenir(), &self.historique(), id).unwrap();
        self.fenetres[fenetre % FENETRES].insert(
            id.into(),
            Tenue {
                messages: lue["messages"].as_array().unwrap().clone(),
                revision: lue["revision"].as_i64(),
                projet: lue["projectId"].as_str().unwrap().into(),
            },
        );
    }

    fn ecrire(&mut self, fenetre: usize, id: &str) -> Result<(), String> {
        let texte = format!("message {}", self.numero());
        let mut tenue = self.fenetres[fenetre % FENETRES].get(id).cloned().unwrap_or_default();
        // Une conversation que cette fenêtre n'a jamais ouverte : elle ne l'écrit que si elle la commence.
        if tenue.revision.is_none() && self.places.contains_key(id) {
            return Ok(());
        }
        if tenue.projet.is_empty() {
            tenue.projet = choisi(&self.projets, self.suivant as usize).unwrap().clone();
        }
        // Un projet supprimé par l'autre fenêtre lui est dit aussitôt.
        if !self.projets.contains(&tenue.projet) {
            tenue.projet = INBOX.into();
        }
        tenue.messages.push(json!({ "role": "user", "content": texte }));
        let mut entree = json!({ "id": id, "projectId": tenue.projet, "messages": tenue.messages });
        if let Some(revision) = tenue.revision {
            entree["revision"] = json!(revision);
        }
        let resume = match self.enregistrer(&entree) {
            Ok(resume) => resume,
            Err(probleme) if probleme.code == Code::ConversationPerimee => {
                self.ouvrir(fenetre, id);
                return Ok(());
            }
            Err(probleme) => return Err(format!("enregistrement refusé : {probleme}")),
        };
        // Ce que l'autre fenêtre y avait écrit entre-temps ne disparaît jamais sans qu'une version le garde.
        let avant = self.messages.get(id).cloned().unwrap_or_default();
        if !tenue.messages.starts_with(&avant) {
            if self.places.get(id) == Some(&Place::Vivante) {
                return Err("une fenêtre qui ne l'avait pas relue a écrit par-dessus l'autre".into());
            }
            let gardees: i64 = self
                .base
                .tenir()
                .query_row(
                    "SELECT COUNT(*) FROM versions_conversation WHERE conversation = ?1",
                    [id],
                    |ligne| ligne.get(0),
                )
                .unwrap();
            if gardees == 0 {
                return Err("des messages remplacés, aucune version gardée".into());
            }
        }
        self.places.insert(id.into(), Place::Vivante);
        self.messages.insert(id.into(), tenue.messages.clone());
        tenue.revision = resume["revision"].as_i64();
        tenue.projet = resume["projectId"].as_str().unwrap().into();
        self.fenetres[fenetre % FENETRES].insert(id.into(), tenue);
        Ok(())
    }

    fn effacer(&mut self, id: &str) {
        let (historique, sorties, donnees) = (
            self.historique(),
            self.dossier.path().join("output"),
            self.dossier.path().to_path_buf(),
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
        let faite =
            effacer_conversation(&mut self.base.tenir(), &self.session, &dossiers, id, &pourquoi, false).unwrap();
        if faite.is_some() {
            self.places.remove(id);
            self.messages.remove(id);
            self.noms.remove(id);
            self.enfants.remove(id);
            self.prises.retain(|_, (la, _)| la != id);
            for fenetre in &mut self.fenetres {
                fenetre.remove(id);
            }
        }
    }

    fn jouer(&mut self, action: Action) -> Result<(), String> {
        let place = |monde: &Monde, id: &str| monde.places.get(id).copied();
        match action {
            Action::CreerProjet if self.projets.len() < 4 => {
                // Deux projets peuvent porter le même nom.
                let entree = json!({ "name": "Film 🎬" });
                let projet = projets::enregistrer(&self.base.tenir(), entree.as_object().unwrap()).unwrap();
                self.projets.push(projet["id"].as_str().unwrap().into());
            }
            Action::RenommerProjet(rang) => {
                let id = choisi(&self.projets, rang).unwrap().clone();
                let entree = json!({ "id": id, "name": format!("Nom {rang}") });
                projets::enregistrer(&self.base.tenir(), entree.as_object().unwrap()).unwrap();
            }
            Action::SupprimerProjet(rang) if self.projets.len() > 1 => {
                let id = self.projets.remove(1 + rang % (self.projets.len() - 1));
                supprimer_projet(&mut self.base.tenir(), &self.session, &id, "").unwrap();
            }
            Action::Ouvrir(fenetre, rang) => self.ouvrir(fenetre, &conversation(rang)),
            Action::Ecrire(fenetre, rang) => self.ecrire(fenetre, &conversation(rang))?,
            Action::Renommer(rang) => {
                let id = conversation(rang);
                if place(self, &id) == Some(Place::Vivante) {
                    let nom = format!("Nom {}", self.numero());
                    conversations::renommer(&mut self.base.tenir(), &json!(id), Some(&json!(nom)), false).unwrap();
                    self.noms.insert(id, nom);
                }
            }
            Action::Deplacer(rang, vers) => {
                let (id, projet) = (conversation(rang), choisi(&self.projets, vers).unwrap().clone());
                if place(self, &id) == Some(Place::Vivante) {
                    deplacer(&mut self.base.tenir(), &self.session, &json!(id), &json!(projet), "").unwrap();
                }
            }
            Action::Supprimer(rang) => {
                let id = conversation(rang);
                let mise =
                    conversations::mettre_a_la_corbeille(&self.base.tenir(), &id, Raison::Utilisateur, "").unwrap();
                if mise {
                    self.places.insert(id, Place::Corbeille);
                }
            }
            Action::ToutSupprimer => {
                conversations::tout_a_la_corbeille(&mut self.base.tenir(), "").unwrap();
                for place in self.places.values_mut() {
                    *place = Place::Corbeille;
                }
            }
            Action::Restaurer(rang) => {
                let id = conversation(rang);
                let rendue = rendre_conversation(&mut self.base.tenir(), &self.session, Some(&json!(id)), "");
                match (rendue, place(self, &id)) {
                    (Ok(_), Some(Place::Corbeille)) => {
                        self.places.insert(id, Place::Vivante);
                    }
                    (Err(probleme), Some(Place::Vivante) | None) if probleme.code == Code::PlusDansLaCorbeille => {}
                    (autre, etait) => return Err(format!("restaurée alors qu'elle était {etait:?} : {autre:?}")),
                }
            }
            Action::Effacer(rang) => self.effacer(&conversation(rang)),
            Action::LancerUnSousAgent(rang) => {
                let parent = conversation(rang);
                if place(self, &parent) == Some(Place::Vivante) {
                    let id = format!("33333333-2222-4333-8444-{:012}", self.numero());
                    let projet = conversations::projet_de(&self.base.tenir(), &parent).unwrap();
                    let messages = json!([{ "role": "user", "content": "Cherche." }]);
                    self.enregistrer(&json!({ "id": id, "projectId": projet, "messages": messages }))
                        .map_err(|probleme| probleme.to_string())?;
                    sous_agents::poser(&self.base.tenir(), &id, &parent, "appel").unwrap();
                    self.enfants.entry(parent).or_default().push(id);
                }
            }
            Action::Prise(rang) => {
                let id = conversation(rang);
                if place(self, &id) == Some(Place::Vivante) {
                    let numero = self.numero();
                    let (run, nom) = (format!("aaaaaaaa-0000-4000-8000-{numero:012}"), format!("{numero}.png"));
                    fs::write(self.dossier.path().join("output").join("image").join(&nom), b"png").unwrap();
                    let fiche = json!({
                        "mediaType": "image", "id": run, "conversationId": id, "workflowId": "krea-2",
                        "workflowName": "Krea 2", "prompt": "un phare", "parameters": {}, "provider": "native",
                        "createdAt": format!("2026-12-01T10:00:00.{numero:03}Z"),
                        "outputs": [{ "source": { "filename": nom, "subfolder": "image", "type": "output" } }],
                    });
                    prises::mettre(&mut self.base.tenir(), &self.session, &fiche, true).unwrap();
                    self.prises.insert(run, (id, None));
                }
            }
            Action::SupprimerPrise(rang) => {
                let vives: Vec<String> = self.prises_ou(|lot| lot.is_none());
                if let Some(run) = choisi(&vives, rang) {
                    let id = self.prises[run].0.clone();
                    let connexion = self.base.tenir();
                    let projet = prises::projet_pour(&connexion, &self.session, &id).unwrap();
                    let mise = prises::mettre_a_la_corbeille(&connexion, &id, run, None, &projet).unwrap();
                    drop(connexion);
                    let lot = mise.ok_or("la prise n'est pas allée à la corbeille")?["id"].clone();
                    self.prises.insert(run.clone(), (id, lot.as_str().map(str::to_string)));
                }
            }
            Action::RestaurerPrise(rang) => {
                let jetees = self.prises_ou(|lot| lot.is_some());
                if let Some(run) = choisi(&jetees, rang) {
                    let (id, lot) = self.prises[run].clone();
                    let connexion = self.base.tenir();
                    // Comme la route `takes/restore`.
                    let entree =
                        prises::entree(&connexion, Some(&json!(id)), Some(&json!(lot))).map_err(|p| p.to_string())?;
                    let projet = prises::projet_pour(&connexion, &self.session, &id).unwrap();
                    let numeros = (entree["project"] != json!(projet))
                        .then(|| prises::numeros_suivants(&connexion, &projet, 1).unwrap());
                    prises::rendre(&connexion, &id, lot.as_deref().unwrap(), numeros.as_deref()).unwrap();
                    drop(connexion);
                    self.prises.insert(run.clone(), (id, None));
                }
            }
            Action::EffacerPrise(rang) => {
                let jetees = self.prises_ou(|lot| lot.is_some());
                if let Some(run) = choisi(&jetees, rang) {
                    let (id, lot) = self.prises[run].clone();
                    let (historique, sorties, donnees) = (
                        self.historique(),
                        self.dossier.path().join("output"),
                        self.dossier.path().to_path_buf(),
                    );
                    let dossiers = Dossiers {
                        historique: &historique,
                        sorties: &sorties,
                        donnees: &donnees,
                    };
                    let mut connexion = self.base.tenir();
                    effacer_prise(
                        &mut connexion,
                        &self.session,
                        &dossiers,
                        Some(&json!(id)),
                        Some(&json!(lot)),
                        false,
                    )
                    .unwrap()
                    .ok_or("la prise n'était plus dans la corbeille")?;
                    drop(connexion);
                    self.prises.remove(run);
                }
            }
            Action::CreerProjet | Action::SupprimerProjet(_) => {}
        }
        self.verifier()
    }

    /// Les prises des conversations de l'historique dont le lot plaît à `voulu`.
    fn prises_ou(&self, voulu: impl Fn(&Option<String>) -> bool) -> Vec<String> {
        self.prises
            .iter()
            .filter(|(_, (id, lot))| self.places.get(id) == Some(&Place::Vivante) && voulu(lot))
            .map(|(run, _)| run.clone())
            .collect()
    }

    /// Rien n'est perdu, rien n'est doublé.
    fn verifier(&self) -> Result<(), String> {
        let connexion = self.base.tenir();
        let ids = |liste: Vec<Value>| -> Vec<String> {
            let mut ids: Vec<String> = liste.iter().map(|l| l["id"].as_str().unwrap().to_string()).collect();
            ids.sort();
            ids
        };
        let attendues = |voulue: Place| -> Vec<String> {
            self.places
                .iter()
                .filter(|(_, place)| **place == voulue)
                .map(|(id, _)| id.clone())
                .collect()
        };
        egal(
            "l'historique",
            &ids(conversations::liste(&connexion).unwrap()),
            &attendues(Place::Vivante),
        )?;
        egal(
            "la corbeille",
            &ids(conversations::corbeille(&connexion).unwrap()),
            &attendues(Place::Corbeille),
        )?;
        let projets: Vec<String> = projets::liste(&connexion)
            .unwrap()
            .iter()
            .map(|projet| projet["id"].as_str().unwrap().to_string())
            .collect();
        egal("les projets", &projets, &self.projets)?;
        for (id, place) in &self.places {
            egal(
                "ses messages",
                &conversations::messages_de(&connexion, id).unwrap(),
                &self.messages[id],
            )?;
            for enfant in self.enfants.get(id).into_iter().flatten() {
                let la = conversations::a_la_corbeille(&connexion, enfant).unwrap();
                egal("un sous-agent suit sa conversation", &la, &(*place == Place::Corbeille))?;
            }
            if *place == Place::Vivante {
                let resume = conversations::resume_de(&connexion, id).unwrap().unwrap();
                let projet = resume["projectId"].as_str().unwrap().to_string();
                if !self.projets.contains(&projet) {
                    return Err(format!("{id} est dans un projet qui n'existe plus"));
                }
                if let Some(nom) = self.noms.get(id) {
                    egal("son nom", &resume["title"], &json!(nom))?;
                }
                for enfant in self.enfants.get(id).into_iter().flatten() {
                    egal(
                        "le projet d'un sous-agent",
                        &conversations::projet_de(&connexion, enfant).unwrap(),
                        &Some(projet.clone()),
                    )?;
                }
            }
        }
        self.verifier_les_prises(&connexion)
    }

    /// Chaque prise est à un seul endroit, son fichier avec elle, sous un numéro qu'aucune autre de son projet n'a.
    fn verifier_les_prises(&self, connexion: &Connection) -> Result<(), String> {
        let mut numeros: HashMap<String, BTreeSet<i64>> = HashMap::new();
        for projet in &self.projets {
            let effaces = prises::numeros_effaces(connexion, projet).unwrap();
            numeros.insert(projet.clone(), effaces.into_iter().collect());
        }
        let mut lues = BTreeSet::new();
        let mut prendre = |projet: &str, prise: i64, run: &str| {
            if prise > prises::dernier_numero(connexion, projet).unwrap() {
                return Err(format!("la prise {prise} dépasse le compteur de {projet}"));
            }
            if !numeros.entry(projet.into()).or_default().insert(prise) {
                return Err(format!("deux prises {prise} dans {projet}"));
            }
            lues.insert(run.to_string());
            Ok(())
        };
        for id in self
            .places
            .iter()
            .filter(|(_, p)| **p == Place::Vivante)
            .map(|(id, _)| id)
        {
            let projet = conversations::projet_de(connexion, id).unwrap().unwrap();
            for creation in prises::liste(connexion, &self.session, id, false, false).unwrap() {
                let prise = creation["outputs"][0]["take"].as_i64().ok_or("une prise sans numéro")?;
                prendre(&projet, prise, creation["id"].as_str().unwrap())?;
            }
        }
        for entree in prises::corbeille(connexion, None).unwrap() {
            let prise = entree["record"]["outputs"][0]["take"]
                .as_i64()
                .ok_or("une prise sans numéro")?;
            prendre(
                entree["project"].as_str().unwrap(),
                prise,
                entree["runId"].as_str().unwrap(),
            )?;
        }
        let attendues: BTreeSet<String> = self
            .prises
            .iter()
            .filter(|(_, (id, _))| self.places.get(id) == Some(&Place::Vivante))
            .map(|(run, _)| run.clone())
            .collect();
        egal("les prises", &lues, &attendues)?;
        let mut fichiers: Vec<String> = fs::read_dir(self.dossier.path().join("output").join("image"))
            .unwrap()
            .map(|fichier| fichier.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        fichiers.sort();
        let mut attendus: Vec<String> = self
            .prises
            .keys()
            .map(|run| format!("{}.png", run[24..].trim_start_matches('0')))
            .collect();
        attendus.sort();
        egal("les fichiers des prises", &fichiers, &attendus)
    }
}

fn egal<T: PartialEq + Debug>(quoi: &str, lu: &T, attendu: &T) -> Result<(), String> {
    if lu == attendu {
        Ok(())
    } else {
        Err(format!("{quoi} : {lu:?} au lieu de {attendu:?}"))
    }
}

/// Joue `actions` dans un monde neuf : le rang de celle qui rate, et pourquoi.
fn jouer(actions: &[Action]) -> Option<(usize, String)> {
    let mut monde = Monde::new();
    actions
        .iter()
        .enumerate()
        .find_map(|(rang, action)| monde.jouer(*action).err().map(|raison| (rang, raison)))
}

/// La plus courte suite qui rate encore, chaque action retirée tour à tour.
fn raccourcir(mut actions: Vec<Action>) -> (Vec<Action>, String) {
    let (rang, mut raison) = jouer(&actions).unwrap();
    actions.truncate(rang + 1);
    let mut ici = 0;
    while ici < actions.len() {
        let mut moins = actions.clone();
        moins.remove(ici);
        match jouer(&moins) {
            Some((rang, autre)) => {
                moins.truncate(rang + 1);
                (actions, raison, ici) = (moins, autre, 0);
            }
            None => ici += 1,
        }
    }
    (actions, raison)
}

/// « Il faut pas une seule trace de ce qui a été supprimé » : aucune table ne la nomme plus, ni elle ni son sous-agent, et
/// leurs dossiers sont partis ; le journal ne garde que son effacement.
#[test]
fn effacee_pour_de_bon_une_conversation_ne_laisse_rien_dans_aucune_table() {
    let mut monde = Monde::new();
    let id = conversation(0);
    for action in [Action::Ecrire(0, 0), Action::LancerUnSousAgent(0), Action::Prise(0)] {
        monde.jouer(action).unwrap();
    }
    let siennes = [id.clone(), monde.enfants[&id][0].clone()];
    let nommees = |monde: &Monde| -> Vec<(String, i64)> {
        let connexion = monde.base.tenir();
        let mut requete = connexion
            .prepare(
                "SELECT m.name FROM sqlite_master m JOIN pragma_table_info(m.name) c \
                 WHERE m.type = 'table' AND c.name = 'conversation' ORDER BY m.name",
            )
            .unwrap();
        let tables = requete.query_map([], |ligne| ligne.get::<_, String>(0)).unwrap();
        tables
            .map(|table| {
                let table = table.unwrap();
                let compte = format!("SELECT COUNT(*) FROM {table} WHERE conversation IN (?1, ?2)");
                let nombre = connexion
                    .query_row(&compte, siennes.each_ref(), |ligne| ligne.get(0))
                    .unwrap();
                (table, nombre)
            })
            .collect()
    };
    for (rang, une) in siennes.iter().enumerate() {
        let connexion = monde.base.tenir();
        connexion
            .execute_batch(&format!(
                "INSERT INTO versions_conversation (conversation, garde_le, json) VALUES ('{une}', 'x', '{{}}');
                 INSERT INTO journal (le, evenement, conversation, json) VALUES ('x', 'essai', '{une}', '{{}}');
                 INSERT INTO tours VALUES ('t{rang}', '{une}', 'fini', 'x', 'x', NULL, '{{\"texte\":\"secret\"}}');
                 INSERT INTO traces (conversation, projet, lieu, existait, media, prompt, appel, cree_le)
                    VALUES ('{une}', 'inbox', 'studio', 1, 'image', 'secret', '{{}}', 'x');
                 INSERT INTO file_creations (id, conversation, projet, lieu, etat, media, modele, prompt, demande, cree_le)
                    VALUES ('f{rang}', '{une}', 'inbox', 'studio', 'attend', 'image', 'm', 'secret', '{{}}', 'x');
                 INSERT INTO programmes (conversation, numero, commande, dossier, automatique, lance_le)
                    VALUES ('{une}', 1, 'secret', 'd', 0, 'x');
                 INSERT INTO lectures (conversation, numero, question, colonnes, dossier, commencee_le)
                    VALUES ('{une}', 1, 'secret', '[]', 'd', 'x');
                 INSERT INTO fichiers_lus (conversation, numero, rang, chemin) VALUES ('{une}', 1, 0, 'secret');
                 INSERT INTO arrivees (conversation, nouveau, depose_le) VALUES ('{une}', '{{}}', 'x');
                 INSERT INTO souvenirs (id, ou, conversation, rang, texte, dit, le)
                    VALUES ('ici{rang}', 'conversation', '{une}', 0, 'secret', 'secret', 'x'),
                           ('partout{rang}', 'partout', '{une}', 0, 'végétarien', 'secret', 'x');
                 INSERT INTO rappels (conversation, rang, ordre, souvenir, ou, texte)
                    VALUES ('{une}', 0, 0, 'ici{rang}', 'conversation', 'secret');
                 INSERT INTO a_retenir (conversation, rang, le, dehors) VALUES ('{une}', 0, 'x', '');
                 INSERT INTO passages_a_faire VALUES ('{une}');
                 INSERT INTO indices VALUES ('{une}', 0, 0, 'x', '{id}', 1, 'secret', 'x');"
            ))
            .unwrap();
        fs::create_dir_all(monde.historique().join(une).join("programmes")).unwrap();
    }
    // Une création envoyée au moteur se range, ou se reprend au lancement : sa ligne part avec elle, pas ici.
    let attendues = |journal: i64| {
        move |(table, nombre): &(String, i64)| match table.as_str() {
            "creations_en_cours" => true,
            "journal" => *nombre == journal,
            _ => *nombre == 0,
        }
    };
    let avant = nommees(&monde);
    assert!(
        avant
            .iter()
            .all(|(table, nombre)| *nombre > 0 || table == "creations_en_cours"),
        "une table neuve : l'essai doit la remplir. {avant:?}"
    );
    monde.jouer(Action::Supprimer(0)).unwrap();
    monde.jouer(Action::Effacer(0)).unwrap();
    let restent: Vec<_> = nommees(&monde).into_iter().filter(|une| !attendues(1)(une)).collect();
    assert!(restent.is_empty(), "il en reste : {restent:?}");
    // Ce qui vaut ailleurs reste, sans la phrase ni le lien vers elle.
    let restes = souvenirs::liste(&monde.base.tenir()).unwrap();
    assert_eq!(restes.len(), 2);
    assert!(
        restes
            .iter()
            .all(|un| un.texte == "végétarien" && un.dit.is_empty() && un.conversation.is_none())
    );
    for une in &siennes {
        assert!(!monde.historique().join(une).exists());
    }
}

/// Un déplacement, un projet supprimé ne sont pas une activité : les conversations gardent la date que le panneau et
/// l'accueil disent, et leur ordre.
#[test]
fn deplacee_une_conversation_garde_sa_date() {
    let mut monde = Monde::new();
    monde.jouer(Action::CreerProjet).unwrap();
    let date = |monde: &Monde| {
        conversations::resume_de(&monde.base.tenir(), &conversation(0))
            .unwrap()
            .unwrap()["updatedAt"]
            .clone()
    };
    monde.jouer(Action::Ecrire(0, 0)).unwrap();
    let ecrite = date(&monde);
    for action in [
        Action::Deplacer(0, 0),
        Action::Deplacer(0, 1),
        Action::SupprimerProjet(0),
    ] {
        std::thread::sleep(std::time::Duration::from_millis(3));
        monde.jouer(action).unwrap();
        assert_eq!(date(&monde), ecrite, "{action:?}");
    }
}

/// Une conversation à la corbeille qu'une autre fenêtre écrit encore : les trois plus courtes suites que le hasard a trouvées.
#[test]
fn ecrite_encore_par_une_fenetre_une_conversation_revient_entiere() {
    use Action::*;
    for suite in [
        // Ses sous-agents restaient à la corbeille.
        vec![Ecrire(0, 0), LancerUnSousAgent(0), Supprimer(0), Ecrire(0, 0)],
        // Sa révision repartait de 1 : une fenêtre en retard écrivait par-dessus l'autre.
        vec![Ecrire(1, 0), Ouvrir(0, 0), Supprimer(0), Ecrire(0, 0), Ecrire(1, 0)],
        // Son projet supprimé entre-temps, ses prises gardaient leurs numéros, déjà pris là où elles arrivent.
        vec![
            CreerProjet,
            Ecrire(0, 1),
            Prise(1),
            Supprimer(1),
            SupprimerProjet(0),
            Ecrire(0, 1),
        ],
    ] {
        assert_eq!(jouer(&suite), None, "{suite:?}");
    }
}

#[test]
fn quel_que_soit_l_ordre_rien_ne_se_perd_ni_ne_se_double() {
    for graine in 1..=SUITES {
        let mut hasard = Hasard(graine.wrapping_mul(0x9E37_79B9_7F4A_7C15));
        let actions: Vec<Action> = (0..ACTIONS).map(|_| hasard.action()).collect();
        if jouer(&actions).is_some() {
            let (courte, raison) = raccourcir(actions);
            panic!("graine {graine} : {raison}\nla plus courte suite : {courte:?}");
        }
    }
}
