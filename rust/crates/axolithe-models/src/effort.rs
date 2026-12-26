//! La force de réflexion d'un modèle dont le gabarit la lit dans `reasoning_effort`, jamais dans `enable_thinking`.
//!
//! Chaque gabarit a ses mots, et un mot qu'il ne connaît pas fait échouer la réponse : aucun n'est sûr pour tous. Ils sont
//! donc demandés au moteur, à l'ouverture (`/apply-template`, axolithe-engines `llama/ecoute.rs`), sans table par modèle. Tout
//! autre gabarit : pas d'`Effort`, et sa requête reste celle d'avant.

use serde_json::{Map, Value, json};

/// Les mots essayés, du plus faible au plus fort. Les deux premiers coupent la réflexion.
pub const MOTS: [&str; 8] = ["none", "off", "minimal", "low", "medium", "high", "xhigh", "max"];
/// Un mot qu'aucun gabarit ne connaît : ce qu'il en fait dit s'il vérifie les autres.
pub const INVENTE: &str = "axolithe";

const MINIMAL: usize = 2;
const HIGH: usize = 5;

/// La force voulue, avant de savoir quels mots ce gabarit accepte.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Voulue {
    /// Le moins possible.
    Aucune,
    Low,
    Medium,
    High,
}

/// Ce qu'un tel modèle écoute.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Effort {
    /// Les rangs, dans `MOTS`, de ceux que son gabarit connaît.
    connus: Vec<usize>,
    /// Le tirage que ses auteurs lui donnent : dans son fichier, sinon `profils::tirage_conseille`.
    pub tirage: Map<String, Value>,
}

impl Effort {
    /// D'après ce que son gabarit écrit d'une même demande : `sans` force dite, avec le mot `invente`, puis avec chacun de
    /// `MOTS` (rien : refusé). Rien quand aucun mot connu n'y change le texte.
    pub fn d_apres(
        sans: &str,
        invente: Option<&str>,
        rendus: &[Option<String>],
        tirage: Map<String, Value>,
    ) -> Option<Self> {
        let connu = |rang: usize, rendu: &str| match invente {
            None => true,
            // Il recopie tout mot sans le vérifier : les trois que tous les modèles connaissent, et ceux qu'il traite à part.
            Some(copie) if copie.contains(INVENTE) => {
                (MINIMAL + 1..=HIGH).contains(&rang) || rendu != copie.replace(INVENTE, MOTS[rang])
            }
            // Il ignore un mot inconnu : celui qui n'y change rien n'est pas connu, sauf le niveau qu'Axolithe nomme High.
            Some(ignore) => rang == HIGH || rendu != ignore,
        };
        let gardes: Vec<(usize, &String)> = rendus
            .iter()
            .enumerate()
            .take(MOTS.len())
            .filter_map(|(rang, rendu)| Some((rang, rendu.as_ref()?)))
            .filter(|(rang, rendu)| connu(*rang, rendu))
            .collect();
        gardes.iter().any(|(_, rendu)| *rendu != sans).then(|| Effort {
            connus: gardes.iter().map(|(rang, _)| *rang).collect(),
            tirage,
        })
    }

    /// Le mot qui coupe la réflexion, quand ce gabarit en a un.
    pub fn muet(&self) -> Option<&'static str> {
        self.connus.iter().find(|rang| **rang < MINIMAL).map(|rang| MOTS[*rang])
    }

    /// Le mot connu le plus proche de la force voulue ; entre deux, le plus faible : jamais plus de réflexion que demandé.
    /// Une force qui réfléchit ne prend pas un mot qui coupe la réflexion, sauf s'il n'y en a pas d'autre.
    pub fn mot(&self, voulue: Voulue) -> Option<&'static str> {
        let rang = match voulue {
            Voulue::Aucune => return self.connus.first().map(|rang| MOTS[*rang]),
            Voulue::Low => 3,
            Voulue::Medium => 4,
            Voulue::High => HIGH,
        };
        self.connus
            .iter()
            .min_by_key(|connu| (**connu < MINIMAL, connu.abs_diff(rang)))
            .map(|connu| MOTS[*connu])
    }
}

/// Le tirage que ses auteurs ont écrit dans un modèle (`general.sampling.*`), sous les noms de la requête.
pub fn tirage_du_fichier(metadonnees: &Map<String, Value>) -> Map<String, Value> {
    [
        ("temp", "temperature"),
        ("top_p", "top_p"),
        ("top_k", "top_k"),
        ("min_p", "min_p"),
    ]
    .into_iter()
    .filter_map(|(ecrit, nom)| {
        let valeur = metadonnees.get(&format!("general.sampling.{ecrit}"))?;
        let valeur = match valeur.as_i64() {
            Some(entier) => json!(entier),
            // Écrit sur 32 bits : 0,95 s'y lit 0,949999988.
            None => json!((valeur.as_f64()? as f32).to_string().parse::<f64>().ok()?),
        };
        Some((nom.to_string(), valeur))
    })
    .collect()
}

#[cfg(test)]
mod essais;
