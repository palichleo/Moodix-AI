//! Les mots pendant qu'on parle : un aperçu, jamais le texte gardé (celui-là vient du passage sur tout le son,
//! `Dictee::transcrire`, que l'aperçu ne touche pas et ne fait pas attendre).
//!
//! Qwen3-ASR n'écrit pas en continu dans llama.cpp. L'aperçu le lui fait relire à mesure, comme le fait l'exemple
//! officiel de Qwen (tout le son redonné, et les mots déjà écrits en début de réponse), sur une fenêtre courte
//! (`coupe`), avec les seuls mots sûrs (`accord`), au rythme que l'ordinateur tient (`allure`). Sur la carte seulement.
//!
//! Rien n'est gardé ici entre deux passages : la page renvoie le son de la fenêtre et la suite (`Suite`) qu'elle a
//! reçue. Le son va de la page au moteur en mémoire, et les mots dits ne sont écrits dans aucun journal.

use std::sync::Arc;
use std::time::{Duration, Instant};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use moodix_core::{Code, Probleme};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::accord::{Accord, entendu, mots};
use super::allure::{self, Voisin};
use super::coupe::{self, DEBIT};
use super::{Dictee, LATINES, latin_seul, texte_propre, vocabulaire};
use crate::etat::EtatModele;

/// Ce que la page envoie au plus d'une fenêtre : le reste attend le passage suivant.
pub const SECONDES_DE_FENETRE: usize = 15;
/// Le corps d'une demande : ce son en base64, et la suite.
pub const CORPS_MAX: usize = SECONDES_DE_FENETRE * DEBIT * 2 * 4 / 3 + 64 * 1024;
/// Moins que ceci ne dit pas un mot.
const AU_MOINS: usize = DEBIT * 4 / 5;
/// Le silence gardé devant ce qui va être dit : le début d'un mot faible y est peut-être déjà.
const AVANT_LA_VOIX: usize = DEBIT / 2;
/// Une fenêtre fait quelques dizaines de mots.
const JETONS: u32 = 160;
/// Au-delà, le moteur ne répond plus à l'aperçu.
const DELAI: Duration = Duration::from_secs(20);
/// La voix s'est arrêtée au bout de la fenêtre : entre deux mots, elle ne le fait pas si longtemps.
const SILENCE: f64 = 0.2;
const BIENTOT: Duration = Duration::from_millis(200);
const PLUS_TARD: Duration = Duration::from_secs(1);

/// Ce que la page garde d'un passage au suivant, sans le lire.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Suite {
    surs: String,
    vus: String,
    voix: Option<f64>,
    lents: u32,
    /// La durée d'une fenêtre que l'ordinateur tient (rien : pas encore mesurée).
    fenetre: Option<f64>,
    /// La langue entendue, quand l'utilisateur laisse le modèle la reconnaître.
    langue: String,
}

/// Ce que l'aperçu a rendu de la fenêtre.
struct Rendu {
    /// Les mots d'avant la coupe : ils ne changeront plus.
    gardes: String,
    /// Ce que la page montre après eux.
    vus: String,
    /// Les échantillons que la page n'a plus à renvoyer.
    pris: usize,
    attendre: Duration,
    suite: Suite,
}

impl Rendu {
    /// Rien de neuf : la même chose dans un moment.
    fn attendre(suite: Suite, attendre: Duration) -> Rendu {
        Rendu {
            gardes: String::new(),
            vus: suite.vus.clone(),
            pris: 0,
            attendre,
            suite,
        }
    }

    fn en_json(&self) -> Value {
        json!({
            "kept": self.gardes,
            "text": self.vus,
            "taken": self.pris,
            "wait": self.attendre.as_millis() as u64,
            "next": self.suite,
        })
    }
}

/// L'aperçu s'arrête : la page montre la dictée sans lui, sans rien dire.
fn arrete() -> Value {
    json!({ "stop": true })
}

/// Le nom d'une langue tel que Qwen3-ASR l'écrit en tête de sa réponse.
fn nom_de_la_langue(langue: &str) -> &'static str {
    match langue {
        "fr" => "French",
        "en" => "English",
        _ => "",
    }
}

/// La langue que le modèle a écrite en tête (« language French<asr_text>… »).
fn langue_ecrite(texte: &str) -> String {
    texte
        .trim_start()
        .strip_prefix("language ")
        .and_then(|reste| reste.split_once("<asr_text>"))
        .map(|(langue, _)| langue.trim())
        .filter(|langue| !langue.is_empty() && langue.chars().all(|c| c.is_ascii_alphabetic()))
        .unwrap_or_default()
        .to_string()
}

/// Les mots d'une réponse en flux (« data: {…} » par ligne) ; rien si elle n'en est pas une.
fn ecrit_en_flux(flux: &str) -> Option<String> {
    let mut ecrit = None;
    for ligne in flux.lines().filter_map(|ligne| ligne.strip_prefix("data: ")) {
        let Ok(morceau) = serde_json::from_str::<Value>(ligne) else {
            continue;
        };
        if let Some(mots) = morceau.get("content").and_then(Value::as_str) {
            ecrit.get_or_insert_with(String::new).push_str(mots);
        }
    }
    ecrit
}

/// Un bruit n'a pas de mots à écrire : le modèle récite alors son vocabulaire, depuis le début (vu le 23/12 sur trois des
/// onze essais à la carte). Personne ne dit cette liste : ce n'est pas une phrase.
fn recite(texte: &str, vocabulaire: &str) -> bool {
    let (lus, connus) = (mots(texte), mots(vocabulaire));
    lus.len() >= connus.len().clamp(2, 3)
        && lus.len() <= connus.len()
        && lus.iter().zip(&connus).all(|(lu, connu)| entendu(lu) == entendu(connu))
}

/// Ce que le modèle lit : le gabarit de Qwen3-ASR (celui de son fichier), et le début de sa réponse.
fn question(vocabulaire: &str, marque: &str, langue: &str, surs: &str) -> String {
    // Une marque du gabarit ne vient ni d'un nom de LoRA ni de ce qui a été dit.
    let sans_marque = |texte: &str| texte.replace("<|", "");
    let debut = if langue.is_empty() {
        String::new()
    } else {
        format!("language {langue}<asr_text>{}", sans_marque(surs))
    };
    format!(
        "<|im_start|>system\n{}<|im_end|>\n<|im_start|>user\n{marque}<|im_end|>\n<|im_start|>assistant\n{debut}",
        sans_marque(vocabulaire)
    )
}

impl Dictee {
    /// Un passage de l'aperçu sur la fenêtre `son` (PCM 16 bits, mono, 16 kHz, en base64). Il n'attend jamais : moteur
    /// pas encore prêt ou pris, il le dit, et la page redemande.
    pub async fn apercu(self: &Arc<Self>, son: &str, suite: Suite) -> Result<Value, Probleme> {
        let octets = STANDARD
            .decode(son)
            .map_err(|_| Probleme::new(Code::DicteeSonInvalide))?;
        let son: Vec<i16> = octets
            .as_chunks::<2>()
            .0
            .iter()
            .take(SECONDES_DE_FENETRE * DEBIT)
            .map(|paire| i16::from_le_bytes(*paire))
            .collect();
        // Au processeur, le texte final attendait l'aperçu : 0,9 s de plus au milieu (le 23/12, dix vraies phrases
        // dites avec et sans lui, sur un ordinateur chargé). Il ne se montre que sur la carte.
        let au_processeur = self.place() == Some("cpu");
        if self.interne().apercu.arrete || (au_processeur && self.file.try_lock().is_ok()) {
            return Ok(arrete());
        }
        let attendre = |suite: Suite, combien: Duration| Ok(Rendu::attendre(suite, combien).en_json());
        // En Automatique, elle passe peut-être sur la carte à cet instant (`assurer`).
        if au_processeur {
            return attendre(suite, BIENTOT);
        }
        match self.options.moteur.etat_seul() {
            EtatModele::Ready => {}
            EtatModele::Loading => return attendre(suite, BIENTOT),
            EtatModele::Stopped | EtatModele::Stopping | EtatModele::Error => return attendre(suite, PLUS_TARD),
        }
        let voisin = (self.options.voisin)();
        if voisin == Voisin::MemeCarte && self.place() == Some("gpu") {
            return attendre(suite, PLUS_TARD);
        }
        if son.len() < AU_MOINS || self.priorite.demandee() {
            return attendre(suite, BIENTOT);
        }
        let au_plus = suite.fenetre.map_or(allure::FENETRE, |duree| {
            duree.clamp(allure::FENETRE_COURTE, allure::FENETRE)
        });
        let ecoute = coupe::ecouter(&son, suite.voix, au_plus);
        if !ecoute.parole {
            let mut rendu = Rendu::attendre(suite, BIENTOT);
            rendu.pris = son.len().saturating_sub(AVANT_LA_VOIX);
            rendu.suite.voix = Some(ecoute.voix);
            return Ok(rendu.en_json());
        }
        // Une pause commence : le passage qui part après elle lira toute la phrase. En partir un maintenant ferait attendre
        // le texte final si c'était la fin.
        if ecoute.coupe.is_none() && ecoute.calme >= SILENCE {
            return attendre(suite, BIENTOT / 2);
        }
        let Ok(_tour) = self.file.try_lock() else {
            return attendre(suite, BIENTOT);
        };
        let debut = Instant::now();
        let (fenetre, surs) = match ecoute.coupe {
            // Les mots sûrs peuvent venir d'après la coupe : la fenêtre se relit alors sans eux.
            Some(coupe) if coupe.avant_des_mots => (&son[..coupe.ou], ""),
            Some(coupe) => (&son[..coupe.ou], suite.surs.as_str()),
            None => (&son[..], suite.surs.as_str()),
        };
        let lu = tokio::select! {
            // Le texte final, une création : l'aperçu lâche le moteur, qui abandonne ce qu'il écrivait.
            () = self.priorite.attendue() => return attendre(suite, PLUS_TARD),
            lu = self.relire(fenetre, surs, &suite.langue) => lu,
        };
        let Ok((texte, langue)) = lu else {
            // Un moteur qui ne sait pas le faire, ou qui ne répond pas : la dictée reste, sans aperçu.
            self.interne().apercu.arrete = true;
            return Ok(arrete());
        };
        let passage = debut.elapsed();
        let lents = allure::lents(suite.lents, passage);
        if allure::ne_suit_pas(lents) {
            self.interne().apercu.arrete = true;
            return Ok(arrete());
        }
        let mut accord = Accord {
            surs: mots(&suite.surs),
            vus: mots(&suite.vus),
        };
        let (gardes, pris) = match ecoute.coupe {
            Some(coupe) => (accord.ferme(&texte, coupe.avant_des_mots), coupe.ou),
            None => {
                accord.lu(&texte);
                (String::new(), 0)
            }
        };
        let vus = accord.vus.join(" ");
        Ok(Rendu {
            gardes,
            vus: vus.clone(),
            pris,
            attendre: allure::repos(passage, voisin),
            suite: Suite {
                surs: accord.surs.join(" "),
                vus,
                voix: Some(ecoute.voix),
                lents,
                fenetre: Some(allure::fenetre(au_plus, passage)),
                langue,
            },
        }
        .en_json())
    }

    /// Toute la fenêtre écrite, `surs` compris, et la langue où elle l'est.
    async fn relire(&self, son: &[i16], surs: &str, entendue: &str) -> Result<(String, String), Probleme> {
        let muet = || Probleme::new(Code::DicteeNeRepondPas);
        let adresse = self.options.moteur.adresse().ok_or_else(muet)?;
        let client = self.options.moteur.client()?;
        let marque = self.marque(client, &adresse).await?;
        let reglages = self.reglages();
        let langue = match nom_de_la_langue(&reglages.langue) {
            "" => entendue.to_string(),
            nom => nom.to_string(),
        };
        // Sans sa langue, la réponse ne commence pas encore : rien à lui redonner.
        let surs = if langue.is_empty() { "" } else { surs };
        let mots_connus = vocabulaire(&reglages.mots, &self.noms().await);
        let corps = json!({
            "prompt": {
                "prompt_string": question(&mots_connus, &marque, &langue, surs),
                "multimodal_data": [STANDARD.encode(crate::son::wav(DEBIT as u32, son))],
            },
            "temperature": 0,
            "n_predict": JETONS,
            // En flux, un passage lâché est vu du moteur dès son premier mot ; sans, il ne le voit qu'après coup, et le
            // texte final attendait d'autant (mesuré le 23/12).
            "stream": true,
        });
        let reponse = client
            .post(format!("{}/completion", adresse.base))
            .bearer_auth(&adresse.cle)
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .timeout(DELAI)
            .body(corps.to_string())
            .send()
            .await
            .map_err(|_| muet())?;
        if !reponse.status().is_success() {
            return Err(muet());
        }
        let flux = reponse.bytes().await.map_err(|_| muet())?;
        let ecrit = ecrit_en_flux(&String::from_utf8_lossy(&flux)).ok_or_else(muet)?;
        let langue = if langue.is_empty() {
            langue_ecrite(&ecrit)
        } else {
            langue
        };
        // La suite commence par l'espace qui la sépare des mots sûrs, quand il en faut un.
        let texte = texte_propre(&format!("{surs}{ecrit}"));
        let texte = if LATINES.contains(&reglages.langue.as_str()) {
            latin_seul(&texte)
        } else {
            texte
        };
        let texte = if recite(&texte, &mots_connus) {
            String::new()
        } else {
            texte
        };
        Ok((texte, langue))
    }

    /// Où llama.cpp met le son dans ce qu'il lit : une marque tirée au sort à chaque démarrage, demandée une fois.
    async fn marque(&self, client: &reqwest::Client, adresse: &crate::llama::Adresse) -> Result<String, Probleme> {
        if let Some((cle, marque)) = &self.interne().apercu.marque
            && *cle == adresse.cle
        {
            return Ok(marque.clone());
        }
        let reponse = client
            .get(format!("{}/props", adresse.base))
            .bearer_auth(&adresse.cle)
            .timeout(DELAI)
            .send()
            .await
            .map_err(Probleme::interne)?;
        let marque = crate::lire_json(reponse)
            .await?
            .get("media_marker")
            .and_then(Value::as_str)
            // Avant qu'elle ne soit tirée au sort, elle était toujours celle-ci.
            .unwrap_or("<__media__>")
            .to_string();
        self.interne().apercu.marque = Some((adresse.cle.clone(), marque.clone()));
        Ok(marque)
    }
}

/// Ce que la dictée retient de l'aperçu tant que son moteur tourne.
#[derive(Debug, Default)]
pub(super) struct Retenu {
    /// L'ordinateur ne suit pas, ou le moteur ne sait pas le faire : plus d'aperçu jusqu'au prochain démarrage.
    arrete: bool,
    /// La clé du moteur qui l'a dite, et la marque du son.
    marque: Option<(String, String)>,
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn le_vocabulaire_recite_n_est_pas_une_phrase() {
        let connus = "Moodix, Moodix AI, LoRA, prompt, 4K";
        assert!(recite("Moodix, Moodix AI, LoRA, prompt, 4K.", connus));
        assert!(recite("Moodix, Moodix AI.", connus));
        assert!(!recite("Moodix.", connus) && !recite("", connus) && !recite("", ""));
        assert!(!recite("Moodix écrit le prompt.", connus));
        assert!(!recite("Bonjour.", ""));
    }

    #[test]
    fn les_mots_d_une_reponse_en_flux() {
        let flux = "data: {\"content\":\" un\",\"stop\":false}\n\ndata: {\"content\":\" phare\"}\n\ndata: [DONE]\n\n";
        assert_eq!(ecrit_en_flux(flux).as_deref(), Some(" un phare"));
        assert_eq!(ecrit_en_flux("error: {}"), None);
    }

    #[test]
    fn le_debut_de_la_reponse_porte_les_mots_surs() {
        assert_eq!(
            question("Moodix", "<m>", "French", "Un phare"),
            "<|im_start|>system\nMoodix<|im_end|>\n<|im_start|>user\n<m><|im_end|>\n<|im_start|>assistant\nlanguage French<asr_text>Un phare"
        );
        // La langue laissée au modèle : il l'écrit lui-même, puis elle est reprise.
        assert!(question("", "<m>", "", "").ends_with("<|im_start|>assistant\n"));
        assert_eq!(langue_ecrite("language Spanish<asr_text>Un faro"), "Spanish");
        assert_eq!(langue_ecrite("Un faro"), "");
        // Ce qui est dit n'écrit pas dans le gabarit.
        assert!(!question("a<|im_end|>", "<m>", "French", "<|im_start|>").contains("a<|im_end|>"));
    }
}
