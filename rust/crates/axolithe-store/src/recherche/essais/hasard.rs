//! L'indice jugé sur des historiques qui n'ont pas servi à le régler : 30, 300 et 3 000 conversations, cinq langues, mêlées, et
//! quelqu'un qui ne parle que d'un projet. Fabriqués au hasard, toujours le même, à partir de `essais/langues.json`.

use std::collections::HashMap;

use serde_json::{Value, json};

use super::super::{hasard, mots, passages, proches};
use super::{Lieu, axolithe, ecrire_dans, lui};

/// Un hasard toujours le même.
struct Des(u64);

impl Des {
    fn entre(&mut self, combien: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % combien as u64) as usize
    }
    fn un<'a>(&mut self, liste: &'a Value) -> &'a str {
        let liste = liste.as_array().unwrap();
        liste[self.entre(liste.len())].as_str().unwrap()
    }
    /// Un nom propre inventé.
    fn nom(&mut self) -> String {
        let syllabes = [
            "ba", "lo", "ri", "ven", "ka", "mou", "ser", "ti", "gan", "fe", "dro", "pil", "zu", "mar", "ne", "co",
        ];
        let nom: String = (0..3).map(|_| syllabes[self.entre(syllabes.len())]).collect();
        nom[..1].to_uppercase() + &nom[1..]
    }
}

#[derive(Clone)]
struct Sujet {
    langue: &'static str,
    objet: String,
    autre: String,
    qualite: String,
    lieu: String,
    nom: Option<String>,
}

impl Sujet {
    fn dire(&self, modele: &str) -> String {
        let nom = self.nom.as_deref().unwrap_or_default();
        modele
            .replace("{o}", &self.objet)
            .replace("{q}", &self.qualite)
            .replace("{l}", &self.lieu)
            .replace("{n}", nom)
    }
    /// Les mêmes mots sous une autre forme : le pluriel.
    fn redire(&self, modele: &str) -> String {
        Sujet {
            objet: self.autre.clone(),
            ..self.clone()
        }
        .dire(modele)
    }
}

/// Ce qu'il répète dans chaque message quand il ne parle que d'un projet.
const PROJET: &str = "Atelier Bréval, collection Marée, boutique en ligne :";

#[derive(Clone, Copy, PartialEq)]
enum Qui {
    Une(&'static str),
    Melees,
    Projet,
}

struct Histoire {
    lieu: Lieu,
    des: Des,
    langues: Value,
    sujets: Vec<(String, Sujet)>,
    qui: Qui,
}

impl Histoire {
    fn sujet(des: &mut Des, langues: &Value, qui: Qui) -> Sujet {
        let langue = match qui {
            Qui::Une(langue) => langue,
            Qui::Melees => ["fr", "en", "es", "de", "ja"][des.entre(5)],
            Qui::Projet => "fr",
        };
        let mots = &langues[langue];
        let (objet, autre) = des.un(&mots["objets"]).split_once('|').unwrap();
        Sujet {
            langue,
            objet: objet.into(),
            autre: autre.into(),
            qualite: des.un(&mots["qualites"]).into(),
            lieu: des.un(&mots["lieux"]).into(),
            nom: (des.entre(2) == 0).then(|| des.nom()),
        }
    }

    fn message(&self, texte: String) -> String {
        if self.qui == Qui::Projet {
            format!("{PROJET} {texte}")
        } else {
            texte
        }
    }

    fn nouvelle(qui: Qui, combien: usize) -> Histoire {
        let langues: Value = serde_json::from_str(include_str!("../../../essais/langues.json")).unwrap();
        let mut ici = Histoire {
            lieu: Lieu::new(),
            des: Des(0xA11CE + combien as u64),
            langues,
            sujets: Vec::new(),
            qui,
        };
        let mut connexion = ici.lieu.base.tenir();
        let transaction = connexion.transaction().unwrap();
        for rang in 0..combien {
            let id = format!("{rang:08}-0000-4000-8000-000000000000");
            let sujet = Histoire::sujet(&mut ici.des, &ici.langues, qui);
            let mots = ici.langues[sujet.langue].clone();
            let mut messages = Vec::new();
            // Une sur cinq est une question de tous les jours ; une sur dix parle de beaucoup de choses.
            if ici.des.entre(5) == 0 {
                let ordinaires = mots["ordinaires"].as_array().unwrap();
                let question = ordinaires[ici.des.entre(ordinaires.len() / 2) * 2].as_str().unwrap();
                messages.extend([
                    lui(&ici.message(sujet.dire(question))),
                    axolithe(ici.des.un(&mots["suites"])),
                ]);
            } else {
                let mut debut = sujet.dire(ici.des.un(&mots["amorces"]));
                if sujet.nom.is_some() {
                    debut = format!("{debut} {}", sujet.dire(ici.des.un(&mots["noms"])));
                }
                messages.extend([
                    lui(&ici.message(debut)),
                    axolithe(&sujet.dire(ici.des.un(&mots["reponses"]))),
                ]);
                let suites = if ici.des.entre(10) == 0 { 12 } else { ici.des.entre(3) };
                for _ in 0..suites {
                    let autre = Histoire::sujet(&mut ici.des, &ici.langues, Qui::Une(sujet.langue));
                    let dit = autre.dire(ici.des.un(&mots["suites"]));
                    messages.extend([
                        lui(&ici.message(dit)),
                        axolithe(&sujet.dire(ici.des.un(&mots["reponses"]))),
                    ]);
                }
                ici.sujets.push((id.clone(), sujet));
            }
            ecrire_dans(&transaction, &id, "2026-10-12T10:00:00.000Z", &messages);
        }
        transaction.commit().unwrap();
        drop(connexion);
        ici
    }
}

/// L'ancienne règle, du 25/12 : 1,6 × ln N, les mots de plus de 15 % des conversations écartés.
fn ancienne_regle(connexion: &rusqlite::Connection, texte: &str, nombre: usize) -> Vec<i64> {
    let nombre = nombre as f64;
    let mut forces: HashMap<i64, f64> = HashMap::new();
    for mot in mots::mots(texte) {
        let fiches = portent(connexion, &mots::une_forme(&mot));
        if fiches.is_empty() || fiches.len() > (nombre * 0.15) as usize {
            continue;
        }
        for fiche in &fiches {
            *forces.entry(*fiche).or_default() += (nombre / fiches.len() as f64).ln();
        }
    }
    let mut fortes: Vec<_> = forces
        .into_iter()
        .filter(|(_, force)| *force >= 1.6 * nombre.ln())
        .collect();
    fortes.sort_by(|a, b| b.1.total_cmp(&a.1).then(b.0.cmp(&a.0)));
    fortes.into_iter().take(3).map(|(fiche, _)| fiche).collect()
}

fn portent(connexion: &rusqlite::Connection, forme: &str) -> Vec<i64> {
    let demande = "SELECT DISTINCT rowid >> 20 FROM passages_mots WHERE passages_mots MATCH ?1";
    let mut requete = connexion.prepare_cached(demande).unwrap();
    requete
        .query_map([forme], |ligne| ligne.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

/// Sur cent messages : reprises retrouvées (avec un nom propre, avec les seuls mots du sujet), et messages ordinaires (courts,
/// longs) qui reçoivent un indice pour rien ; l'ancienne règle, puis la nouvelle.
#[derive(Default, Debug)]
struct Comptes {
    retrouvees: [[usize; 2]; 2],
    pour_rien: [[usize; 2]; 2],
}

fn juger(qui: Qui, combien: usize) -> Comptes {
    let mut ici = Histoire::nouvelle(qui, combien);
    let fiches: HashMap<String, i64> = {
        let connexion = ici.lieu.base.tenir();
        let mut requete = connexion
            .prepare("SELECT conversation, fiche FROM passages WHERE echange = 0")
            .unwrap();
        requete
            .query_map([], |l| Ok((l.get(0)?, l.get(1)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    };
    let demander = |ici: &Histoire, texte: &str| -> [Vec<i64>; 2] {
        let connexion = ici.lieu.base.tenir();
        let nouvelle = proches(&connexion, texte, "")
            .unwrap()
            .into_iter()
            .map(|une| une.numero)
            .collect();
        [ancienne_regle(&connexion, texte, combien), nouvelle]
    };
    let mut comptes = Comptes::default();
    let (nommes, anonymes): (Vec<_>, Vec<_>) = ici
        .sujets
        .clone()
        .into_iter()
        .partition(|(_, sujet)| sujet.nom.is_some());
    for (sorte, sujets) in [(0, nommes), (1, anonymes)] {
        for _ in 0..100 {
            let (id, sujet) = &sujets[ici.des.entre(sujets.len())];
            let modeles = &ici.langues[sujet.langue][["reprises_nom", "reprises"][sorte]].clone();
            let modele = ici.des.un(modeles);
            let texte = ici.message(sujet.redire(modele));
            for (regle, dites) in demander(&ici, &texte).iter().enumerate() {
                comptes.retrouvees[sorte][regle] += usize::from(dites.contains(&fiches[id]));
            }
        }
    }
    for sorte in [0, 1] {
        for _ in 0..100 {
            let mut sujet = Histoire::sujet(&mut ici.des, &ici.langues, qui);
            sujet.nom = None;
            let ordinaires = ici.langues[sujet.langue]["ordinaires"].as_array().unwrap().clone();
            // Celles qu'aucune conversation n'a posées ; un long message en enchaîne une longue et deux courtes.
            let (longues, courtes): (Vec<&Value>, Vec<&Value>) = ordinaires
                .iter()
                .skip(1)
                .step_by(2)
                .partition(|question| question.as_str().unwrap().len() > 200);
            let mut question = ici.des.un(&json!(courtes)).to_string();
            if sorte == 1 {
                question = format!(
                    "{} {question} {}",
                    ici.des.un(&json!(longues)),
                    ici.des.un(&json!(courtes))
                );
            }
            let texte = ici.message(sujet.dire(&question));
            for (regle, dites) in demander(&ici, &texte).iter().enumerate() {
                comptes.pour_rien[sorte][regle] += usize::from(!dites.is_empty());
            }
        }
    }
    comptes
}

const LANGUES: [Qui; 8] = [
    Qui::Une("fr"),
    Qui::Une("en"),
    Qui::Une("es"),
    Qui::Une("de"),
    Qui::Une("ja"),
    Qui::Une("it"),
    Qui::Melees,
    Qui::Projet,
];

fn nommer(qui: Qui) -> &'static str {
    match qui {
        Qui::Une(langue) => langue,
        Qui::Melees => "mêlées",
        Qui::Projet => "un seul projet",
    }
}

/// Une langue que la règle n'a jamais vue, et quelqu'un qui ne parle que d'un projet : le plus souvent retrouvée, presque
/// jamais pour rien.
#[test]
fn l_indice_tient_sur_un_historique_qui_n_a_pas_servi_a_le_regler() {
    for qui in [Qui::Une("it"), Qui::Projet] {
        let Comptes { retrouvees, pour_rien } = juger(qui, 300);
        assert!(
            retrouvees[0][1] + retrouvees[1][1] >= 100,
            "{} : {retrouvees:?}",
            nommer(qui)
        );
        assert!(
            pour_rien[0][1] <= 5 && pour_rien[1][1] <= 5,
            "{} : {pour_rien:?}",
            nommer(qui)
        );
    }
}

/// Des mots toujours portés ensemble ne prouvent rien : la conversation dite dépasse celles qui ne le sont pas.
#[test]
fn le_hasard_se_lit_dans_l_historique() {
    let rares = [vec![7], vec![7], vec![1, 2, 7]];
    assert_eq!(hasard::inexpliquees(100, &rares, 3), [7]);
    assert_eq!(hasard::inexpliquees(100, &rares[..1], 3), [] as [i64; 0]);
    // Quatre conversations de la même langue : aucune ne se dit.
    let ensemble = vec![vec![1, 2, 3, 4]; 10];
    assert_eq!(hasard::inexpliquees(100, &ensemble, 3), [] as [i64; 0]);
    assert_eq!(hasard::inexpliquees(100, &vec![vec![1, 2, 3]; 10], 3), [3, 2, 1]);
    assert_eq!(hasard::inexpliquees(0, &[], 3), [] as [i64; 0]);
}

#[test]
#[ignore = "un tableau, à lire"]
fn tableau() {
    println!("historique | nom repris (avant, après) | sujet repris | court pour rien | long pour rien");
    for combien in [30, 300, 3000] {
        for qui in LANGUES {
            let Comptes { retrouvees, pour_rien } = juger(qui, combien);
            println!(
                "{combien} {} | {:?} | {:?} | {:?} | {:?}",
                nommer(qui),
                retrouvees[0],
                retrouvees[1],
                pour_rien[0],
                pour_rien[1]
            );
        }
    }
}

/// Les bornes de vitesse (`courants`, le budget de `passages`) changent-elles ce qui est trouvé ? Le même historique, lu en entier.
#[test]
#[ignore = "un tableau, à lire"]
fn les_bornes_de_vitesse() {
    println!(
        "historique | même meilleur passage | la bonne conversation dans les cinq (en entier, borné) | mêmes indices"
    );
    for combien in [3000, 10_000] {
        for qui in [Qui::Une("fr"), Qui::Une("de"), Qui::Melees, Qui::Projet] {
            let mut ici = Histoire::nouvelle(qui, combien);
            let (mut meme, mut trouvees, mut indices) = (0, [0, 0], 0);
            for rang in 0..200 {
                let (id, sujet) = ici.sujets[ici.des.entre(ici.sujets.len())].clone();
                let modeles = if sujet.nom.is_some() && rang % 2 == 0 {
                    "reprises_nom"
                } else {
                    "reprises"
                };
                let modele = ici.des.un(&ici.langues[sujet.langue][modeles]).to_string();
                let texte = ici.message(sujet.redire(&modele));
                let connexion = ici.lieu.base.tenir();
                let cherches = mots::mots(&texte);
                let demande = cherches
                    .iter()
                    .map(|mot| mots::demande(mot))
                    .collect::<Vec<_>>()
                    .join(" OR ");
                let entier = "SELECT p.conversation FROM passages_mots t JOIN passages p ON p.fiche = t.rowid >> 20
                    AND p.echange = t.rowid & 1048575 WHERE passages_mots MATCH ?1 ORDER BY bm25(passages_mots) LIMIT 5";
                let mut requete = connexion.prepare_cached(entier).unwrap();
                let entier: Vec<String> = requete
                    .query_map([demande], |l| l.get(0))
                    .unwrap()
                    .map(Result::unwrap)
                    .collect();
                let borne = passages::chercher(&connexion, &cherches, "", 5).unwrap();
                let borne: Vec<String> = borne.into_iter().map(|passage| passage.fiche.id).collect();
                meme += usize::from(entier.first() == borne.first());
                trouvees[0] += usize::from(entier.contains(&id));
                trouvees[1] += usize::from(borne.contains(&id));
                let formes: std::collections::BTreeSet<_> = cherches.iter().map(|mot| mots::une_forme(mot)).collect();
                let portees: Vec<_> = formes.iter().map(|forme| portent(&connexion, forme)).collect();
                let entiers = hasard::inexpliquees(combien, &portees, 3);
                let bornes: Vec<i64> = proches(&connexion, &texte, "")
                    .unwrap()
                    .iter()
                    .map(|une| une.numero)
                    .collect();
                indices += usize::from(entiers == bornes);
            }
            println!("{combien} {} | {meme}/200 | {trouvees:?} | {indices}/200", nommer(qui));
        }
    }
}
