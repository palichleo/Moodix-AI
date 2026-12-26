//! Les étapes d'un tour pendant qu'il se fait (`axolithe_store::etapes` dit ce qu'est une étape). L'étape en cours est
//! tenue par le tour vivant, pour la page qui le suit ; finie, elle rejoint les étapes du tour (sa ligne), puis le
//! message d'Axolithe à la prochaine écriture de la conversation. Rouverte, la conversation les retrouve ; repris après
//! un arrêt du serveur, le tour continue à la suite. L'étape en cours au moment d'un arrêt net n'est pas gardée.

use std::time::Instant;

use serde_json::{Value, json};

use axolithe_agent::valeur::{ecrit_par_l_utilisateur, role_est};
use axolithe_store::etapes::{CHAMP, ETAPES_MAX, Etape, Genre, Issue, Lignes};

/// Ce que la page qui revient lit de la sortie d'une commande en cours : sa fin, en caractères.
pub const SORTIE_MAX: usize = 4000;

/// L'étape en cours d'un tour.
#[derive(Debug, Clone)]
pub struct Ouverte {
    pub genre: Genre,
    pub resume: String,
    pub depuis: Instant,
    /// Ce que montre le bloc d'un allègement en cours.
    pub compact: Option<axolithe_store::compact::Compact>,
    /// La page du web qui se lit (`webfetch`), puis celle qui a été lue.
    pub web: Option<axolithe_store::web::PageLue>,
    /// La recherche sur le web qui se fait (`websearch`), puis ses résultats.
    pub recherche: Option<axolithe_store::web::Recherche>,
    /// Les anciennes conversations trouvées, ou celle lue (`recall`).
    pub anciennes: Option<axolithe_store::recherche::vues::Anciennes>,
    /// La maquette montrée (`preview`) ; dite juste avant sa fin.
    pub apercu: Option<axolithe_store::apercus::vue::Vue>,
    /// Ce qui l'a empêchée de faire ce qu'elle devait, avec le code d'une commande ; dit juste avant sa fin.
    pub issue: Option<(Issue, Option<i32>)>,
    /// Elle attend votre accord (posé ici, ou dans la conversation principale pour un sous-agent) : dit à la page
    /// pendant qu'elle dure, jamais gardé.
    pub accord: bool,
    /// L'appel d'outil dont elle est l'étape, ou dont elle attend l'accord.
    pub appel: Option<String>,
    /// Ce qu'une écriture a changé ; dit juste avant sa fin.
    pub lignes: Option<Lignes>,
    /// Les appels des sous-agents (genre `delegue`).
    pub appels: Vec<String>,
    /// Le modèle écrit encore l'appel : montrée pendant ce temps, jamais gardée.
    pub s_ecrit: bool,
    /// La fin de ce que la commande a écrit : dite à la page pendant qu'elle tourne, jamais gardée.
    sortie: String,
    /// Depuis quand elle est de côté : une autre se fait, son temps à elle s'arrête.
    de_cote: Option<Instant>,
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
            anciennes: None,
            apercu: None,
            issue: None,
            accord: false,
            appel: None,
            lignes: None,
            appels: Vec::new(),
            s_ecrit: false,
            sortie: String::new(),
            de_cote: None,
        }
    }

    /// La même, pour l'appel `appel`.
    pub fn de_l_appel(mut self, appel: &str) -> Ouverte {
        self.appel = Some(appel.to_string());
        self
    }

    /// Mise de côté le temps d'une autre étape.
    pub fn de_cote(mut self) -> Ouverte {
        self.de_cote = Some(Instant::now());
        self
    }

    /// De nouveau en cours : le temps passé de côté est celui de l'autre étape, jamais compté deux fois.
    pub fn reprise(mut self) -> Ouverte {
        if let Some(depuis) = self.de_cote.take() {
            self.depuis += depuis.elapsed();
        }
        self
    }

    /// Ce que la commande vient d'écrire ; seule la fin de tout ce qu'elle a écrit est tenue.
    pub fn ecrit(&mut self, texte: &str) {
        self.sortie.push_str(texte);
        let trop = self.sortie.chars().count().saturating_sub(SORTIE_MAX);
        if let Some((coupe, _)) = self.sortie.char_indices().nth(trop) {
            self.sortie.drain(..coupe);
        }
    }

    /// Finie maintenant ; `resume` : ce qu'elle était, quand on ne le sait qu'à sa fin.
    pub fn finie(&self, resume: Option<&str>) -> Etape {
        let ms = u64::try_from(self.depuis.elapsed().as_millis()).unwrap_or(u64::MAX);
        Etape::new(self.genre, ms, resume.unwrap_or(&self.resume))
            .avec_compact(self.compact.clone())
            .avec_web(self.web.clone())
            .avec_recherche(self.recherche.clone())
            .avec_anciennes(self.anciennes.clone())
            .avec_apercu(self.apercu.clone())
            .avec_issue(
                self.issue.map(|(issue, _)| issue),
                self.issue.and_then(|(_, code)| code),
            )
            .avec_appel(self.appel.clone())
            .avec_lignes(self.lignes)
            .avec_appels(self.appels.clone())
    }

    /// Ce que la page en lit : `{genre, ms, resume}`, le temps passé jusqu'ici ; `accord` quand elle attend le vôtre,
    /// `sortie` quand la commande a déjà écrit.
    pub fn json(&self) -> Value {
        let mut json = self.finie(None).json();
        if let Some(objet) = json.as_object_mut() {
            if self.accord {
                objet.insert("accord".into(), json!(true));
            }
            if !self.sortie.is_empty() {
                objet.insert("sortie".into(), json!(self.sortie));
            }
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
        let portees: usize = messages[debut_de_la_reponse(messages)..]
            .iter()
            .map(|message| axolithe_store::etapes::lire(message).len())
            .sum();
        Carnet {
            posees: portees.min(finies.len()),
        }
    }

    /// Pose les étapes finies qui ne le sont pas encore sur le dernier message d'Axolithe du tour (ceux d'après le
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

/// Le même, pour tout le tour quand des messages écrits pendant lui l'ont coupé en blocs : chaque bloc d'avant dit que la
/// réponse continue (`axolithe_store::bilan`).
fn debut_de_la_reponse(messages: &[Value]) -> usize {
    let mut debut = debut_du_tour(messages);
    while let Some(avant) = messages[..debut]
        .iter()
        .rposition(|message| role_est(message, "assistant"))
        .filter(|rang| axolithe_store::bilan::continue_apres(&messages[*rang]))
    {
        debut = debut_du_tour(&messages[..avant]);
    }
    debut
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
        axolithe_store::etapes::lire(message)
            .iter()
            .map(|etape| etape.genre.nom())
            .collect()
    }

    fn etape(genre: Genre, ms: u64, resume: &str) -> Value {
        Etape::new(genre, ms, resume).json()
    }

    #[test]
    fn les_etapes_attendent_un_message_d_axolithe_puis_s_y_posent_dans_l_ordre() {
        let mut carnet = Carnet::default();
        let mut finies = vec![etape(Genre::Pense, 4200, "Un phare.\nPuis la mer.")];
        // Rien d'Axolithe encore dans ce tour : le message d'un tour d'avant ne les reçoit pas.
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
    fn repris_apres_un_message_livre_en_route_rien_n_est_pose_deux_fois() {
        let finies = vec![
            etape(Genre::Lit, 1, "a.rs"),
            etape(Genre::Lit, 2, "b.rs"),
            etape(Genre::Lit, 3, "c.rs"),
        ];
        let sien = |etapes: &[Value], bilan: Value| json!({"role": "assistant", "content": "", "etapes": etapes, "bilan": bilan});
        let suite = json!({"ms": 3, "suite": true});
        let message = json!({"role": "user", "content": "Ajoute ceci."});
        let avant = [
            json!({"role": "user", "content": "Avant."}),
            sien(&[etape(Genre::Lit, 9, "z.rs")], json!({"ms": 9})),
            json!({"role": "user", "content": "Lis."}),
        ];
        // Deux messages livrés ensemble, puis un autre ; Axolithe a repris la main, ou pas encore.
        let coupe = [
            sien(&finies[..1], suite.clone()),
            message.clone(),
            message.clone(),
            sien(&finies[1..2], suite),
            message,
        ];
        for ici in [None, Some(sien(&finies[2..], Value::Null))] {
            let mut messages: Vec<Value> = avant.iter().chain(&coupe).cloned().chain(ici.clone()).collect();
            let deja = if ici.is_some() { 3 } else { 2 };
            let mut carnet = Carnet::repris(&finies[..deja], &messages);
            messages.push(json!({"role": "assistant", "content": "Voilà."}));
            carnet.poser(&finies, &mut messages);
            let attendu = if ici.is_some() { vec![] } else { vec!["lit"] };
            assert_eq!(genres(messages.last().unwrap()), attendu, "{messages:?}");
        }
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
    fn la_sortie_d_une_commande_se_dit_en_cours_et_ne_se_garde_pas() {
        let mut commande = Ouverte::new(Genre::Commande, "npm test").de_l_appel("call_1");
        assert!(commande.json().get("sortie").is_none());
        commande.ecrit("début ");
        commande.ecrit(&"é".repeat(SORTIE_MAX - 1));
        commande.ecrit("!");
        let dite = commande.json()["sortie"].as_str().unwrap().to_string();
        assert_eq!(dite.chars().count(), SORTIE_MAX);
        assert!(dite.starts_with('é') && dite.ends_with("é!"));
        let gardee = commande.finie(None).json();
        assert!(gardee.get("sortie").is_none());
        assert_eq!(gardee["appel"], "call_1");
    }

    #[test]
    fn une_etape_mise_de_cote_ne_compte_pas_le_temps_de_l_autre() {
        let mut ouverte = Ouverte::new(Genre::Delegue, "2 sous-agents");
        let maintenant = Instant::now();
        let il_y_a = |secondes| {
            maintenant
                .checked_sub(std::time::Duration::from_secs(secondes))
                .unwrap()
        };
        ouverte.depuis = il_y_a(100);
        ouverte.de_cote = Some(il_y_a(60));
        let ms = ouverte.reprise().finie(None).ms;
        assert!((40_000..45_000).contains(&ms), "{ms}");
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
