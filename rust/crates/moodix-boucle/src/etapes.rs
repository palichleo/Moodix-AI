//! Les étapes d'un tour pendant qu'il se fait (`moodix_store::etapes` dit ce qu'est une étape). L'étape en cours est
//! tenue par le tour vivant, pour la page qui le suit ; finie, elle rejoint les étapes du tour (sa ligne), puis le
//! message de Moodix à la prochaine écriture de la conversation. Rouverte, la conversation les retrouve ; repris après
//! un arrêt du serveur, le tour continue à la suite. L'étape en cours au moment d'un arrêt net n'est pas gardée.

use std::time::Instant;

use serde_json::{Value, json};

use moodix_agent::valeur::{ecrit_par_l_utilisateur, role_est};
use moodix_store::etapes::{CHAMP, ETAPES_MAX, Etape, Genre, Issue};

/// L'étape en cours d'un tour.
#[derive(Debug, Clone)]
pub struct Ouverte {
    pub genre: Genre,
    pub resume: String,
    pub depuis: Instant,
    /// Ce que montre le bloc d'un allègement en cours.
    pub compact: Option<moodix_store::compact::Compact>,
    /// La page du web qui se lit (`webfetch`), puis celle qui a été lue.
    pub web: Option<moodix_store::web::PageLue>,
    /// La recherche sur le web qui se fait (`websearch`), puis ses résultats.
    pub recherche: Option<moodix_store::web::Recherche>,
    /// Ce qui l'a empêchée de faire ce qu'elle devait, avec le code d'une commande ; dit juste avant sa fin.
    pub issue: Option<(Issue, Option<i32>)>,
    /// Elle attend votre accord (posé ici, ou dans la conversation principale pour un sous-agent) : dit à la page
    /// pendant qu'elle dure, jamais gardé.
    pub accord: bool,
}

impl Ouverte {
    pub fn new(genre: Genre, resume: &str) -> Ouverte {
        Ouverte {
            genre,
            resume: resume.to_string(),
            depuis: Instant::now(),
            compact: None,
            web: None,
            recherche: None,
            issue: None,
            accord: false,
        }
    }

    /// Finie maintenant ; `resume` : ce qu'elle était, quand on ne le sait qu'à sa fin.
    pub fn finie(&self, resume: Option<&str>) -> Etape {
        let ms = u64::try_from(self.depuis.elapsed().as_millis()).unwrap_or(u64::MAX);
        Etape::new(self.genre, ms, resume.unwrap_or(&self.resume))
            .avec_compact(self.compact.clone())
            .avec_web(self.web.clone())
            .avec_recherche(self.recherche.clone())
            .avec_issue(
                self.issue.map(|(issue, _)| issue),
                self.issue.and_then(|(_, code)| code),
            )
    }

    /// Ce que la page en lit : `{genre, ms, resume}`, le temps passé jusqu'ici ; `accord` quand elle attend le vôtre.
    pub fn json(&self) -> Value {
        let mut json = self.finie(None).json();
        if self.accord
            && let Some(objet) = json.as_object_mut()
        {
            objet.insert("accord".into(), json!(true));
        }
        json
    }
}

/// Les étapes du tour déjà posées sur ses messages.
#[derive(Debug, Default)]
pub struct Carnet {
    posees: usize,
}

impl Carnet {
    /// Le carnet d'un tour repris après un arrêt : ce que ses messages portent déjà, parmi les étapes de sa ligne.
    pub fn repris(finies: &[Value], messages: &[Value]) -> Carnet {
        let portees: usize = messages[debut_du_tour(messages)..]
            .iter()
            .map(|message| moodix_store::etapes::lire(message).len())
            .sum();
        Carnet {
            posees: portees.min(finies.len()),
        }
    }

    /// Pose les étapes finies qui ne le sont pas encore sur le dernier message de Moodix du tour (ceux d'après le
    /// dernier message de l'utilisateur), à la suite de celles qu'il a déjà. Sans un tel message, elles attendent.
    pub fn poser(&mut self, finies: &[Value], messages: &mut [Value]) {
        let Some(nouvelles) = finies.get(self.posees..).filter(|nouvelles| !nouvelles.is_empty()) else {
            return;
        };
        let debut = debut_du_tour(messages);
        let Some(message) = messages[debut..]
            .iter_mut()
            .rev()
            .find(|message| role_est(message, "assistant"))
            .and_then(Value::as_object_mut)
        else {
            return;
        };
        let mut etapes = match message.get(CHAMP) {
            Some(Value::Array(deja)) => deja.clone(),
            Some(_) | None => Vec::new(),
        };
        let place = ETAPES_MAX.saturating_sub(etapes.len());
        etapes.extend(nouvelles.iter().take(place).cloned());
        message.insert(CHAMP.into(), json!(etapes));
        self.posees = finies.len();
    }
}

/// Le rang du premier message du tour : celui d'après le dernier message de l'utilisateur.
pub(crate) fn debut_du_tour(messages: &[Value]) -> usize {
    messages
        .iter()
        .rposition(ecrit_par_l_utilisateur)
        .map_or(0, |rang| rang + 1)
}

/// Ce que l'attente d'un accord montre de ce qui est demandé : sa première ligne, suivie de « … » s'il y en a d'autres.
pub fn premiere_ligne(demande: &str) -> String {
    let (premiere, reste) = demande.trim().split_once('\n').unwrap_or((demande.trim(), ""));
    let premiere = premiere.trim_end();
    if reste.is_empty() {
        premiere.to_string()
    } else {
        format!("{premiere} …")
    }
}

/// Le résumé d'une réflexion : sa première ligne qui dit quelque chose.
pub fn debut_de_pensee(reflexion: &str) -> &str {
    reflexion
        .lines()
        .map(str::trim)
        .find(|ligne| !ligne.is_empty())
        .unwrap_or_default()
}

#[cfg(test)]
mod essais {
    use super::*;

    fn genres(message: &Value) -> Vec<&'static str> {
        moodix_store::etapes::lire(message)
            .iter()
            .map(|etape| etape.genre.nom())
            .collect()
    }

    fn etape(genre: Genre, ms: u64, resume: &str) -> Value {
        Etape::new(genre, ms, resume).json()
    }

    #[test]
    fn les_etapes_attendent_un_message_de_moodix_puis_s_y_posent_dans_l_ordre() {
        let mut carnet = Carnet::default();
        let mut finies = vec![etape(Genre::Pense, 4200, "Un phare.\nPuis la mer.")];
        // Rien de Moodix encore dans ce tour : le message d'un tour d'avant ne les reçoit pas.
        let mut messages = vec![
            json!({"role": "user", "content": "Avant."}),
            json!({"role": "assistant", "content": "Réponse d'avant."}),
            json!({"role": "user", "content": "Un phare."}),
        ];
        carnet.poser(&finies, &mut messages);
        assert!(messages[1].get("etapes").is_none());
        // Son appel écrit : elles s'y posent ; ce qui suit s'y ajoute, même après une image lue pour lui.
        messages.push(json!({"role": "assistant", "content": "", "tool_calls": []}));
        carnet.poser(&finies, &mut messages);
        assert_eq!(
            messages[3]["etapes"],
            json!([{"genre": "pense", "ms": 4200, "resume": "Un phare. Puis la mer."}])
        );
        finies.push(etape(Genre::Attend, 900, "Krea 2"));
        finies.push(etape(Genre::Genere, 48_000, "Krea 2"));
        messages.push(json!({"role": "tool", "tool_call_id": "a", "content": "{}"}));
        messages.push(json!({"role": "user", "internal": true, "content": "Copies."}));
        carnet.poser(&finies, &mut messages);
        assert_eq!(genres(&messages[3]), ["pense", "attend", "genere"]);
        // Sa réponse écrite : les suivantes vont sur elle. Posées, elles ne le sont pas deux fois.
        messages.push(json!({"role": "assistant", "content": "Voilà."}));
        finies.push(etape(Genre::Pense, 2000, ""));
        carnet.poser(&finies, &mut messages);
        carnet.poser(&finies, &mut messages);
        assert_eq!(genres(&messages[3]), ["pense", "attend", "genere"]);
        assert_eq!(genres(&messages[6]), ["pense"]);
        // Repris après un arrêt : ce que les messages portent déjà n'est pas posé de nouveau.
        let mut repris = Carnet::repris(&finies, &messages);
        finies.push(etape(Genre::Lit, 300, "PRISE 1"));
        repris.poser(&finies, &mut messages);
        assert_eq!(genres(&messages[3]), ["pense", "attend", "genere"]);
        assert_eq!(genres(&messages[6]), ["pense", "lit"]);
    }

    #[test]
    fn une_etape_en_cours_dit_son_temps_puis_finit_avec_son_resume() {
        let ouverte = Ouverte::new(Genre::Lit, "");
        assert_eq!(ouverte.json()["genre"], "lit");
        assert!(ouverte.json()["ms"].is_u64());
        assert_eq!(ouverte.finie(Some("PRISE 2")).resume, "PRISE 2");
        assert_eq!(Ouverte::new(Genre::Genere, "Krea 2").finie(None).resume, "Krea 2");
    }

    #[test]
    fn une_demande_sur_plusieurs_lignes_se_montre_par_la_premiere() {
        assert_eq!(premiere_ligne("npm test"), "npm test");
        assert_eq!(premiere_ligne("cd outils\r\nnode a.mjs\n"), "cd outils …");
    }

    #[test]
    fn une_reflexion_se_resume_par_sa_premiere_ligne() {
        assert_eq!(debut_de_pensee("\n  \n Horizon bas. \nLa suite."), "Horizon bas.");
        assert_eq!(debut_de_pensee("  "), "");
    }
}
