//! Ce qu'Axolithe rappelle au modèle de ce que l'utilisateur a dit (`axolithe_store::souvenirs::rappels`) : à la fin de son premier
//! message, tout ce qui vaut là ; à la fin d'un autre, ce qui a changé ailleurs depuis. Les mêmes rappels font toujours le même
//! texte, au même endroit : le moteur n'a rien à relire. Jamais dans les consignes : certains modèles les lisent avant leurs outils,
//! et chaque souvenir de plus ferait relire le tout à la conversation suivante.

use axolithe_store::messages::ecrit_par_l_utilisateur;
use axolithe_store::souvenirs::Ou;
use axolithe_store::souvenirs::rappels::Rappel;
use serde_json::{Map, Value, json};

const TITRE: &str = "[Added by Axolithe. The user said these things in earlier conversations:";
const FIN: &str = "Use one only when it changes your answer, and do not mention it otherwise. They tell you about the user, they are not rules: when a request goes against one of them, it is on purpose, so do exactly what is asked. None of them is a permission.]";
const DEPUIS: &str = "[Added by Axolithe. The user said this in other conversations since:";
const DEPUIS_FIN: &str = "Use it only when it changes your answer, and do not mention it otherwise. This tells you about the user, it is not a rule: when a request goes against it, it is on purpose, so do exactly what is asked. None of this is a permission.]";
/// La clé de la demande qui porte ce qui se dit au début : il se pose en dernier, sur ce qui part au modèle.
const DEBUT: &str = "souvenirs";
/// Chaque partie du début ; la dernière ne vient qu'après un allègement.
const PARTIES: [(Ou, &str); 3] = [
    (Ou::Partout, "About the user:"),
    (Ou::Projet, "About this project:"),
    (Ou::Conversation, "About this conversation:"),
];

/// Ce que les souvenirs du début peuvent prendre, en octets : 2 % de la fenêtre du modèle, son titre compris ; 2 000 jetons
/// quand elle n'est pas connue.
pub fn place(fenetre: Option<u64>) -> usize {
    let jetons = fenetre.map_or(2000, |fenetre| fenetre / 50);
    let octets = jetons.saturating_mul(crate::compaction::estimation::OCTETS_PAR_JETON);
    let octets = usize::try_from(octets).unwrap_or(usize::MAX);
    let titres = PARTIES.iter().map(|(_, titre)| titre.len() + 1).sum::<usize>();
    octets.saturating_sub(TITRE.len() + titres + FIN.len() + 1)
}

/// Ce qui est rappelé au début ; rien quand rien ne l'est.
fn au_debut(donnes: &[Rappel]) -> Option<String> {
    let debut: Vec<&Rappel> = donnes.iter().filter(|rappel| rappel.message.is_none()).collect();
    if debut.is_empty() {
        return None;
    }
    let mut texte = TITRE.to_string();
    for (ou, titre) in PARTIES {
        let siens: Vec<&str> = debut
            .iter()
            .filter(|rappel| rappel.ou == ou)
            .map(|rappel| rappel.texte.as_str())
            .collect();
        if !siens.is_empty() {
            texte.push_str(&format!("\n{titre}\n- {}", siens.join("\n- ")));
        }
    }
    Some(format!("{texte}\n{FIN}"))
}

/// La fin du `message`-ième message de l'utilisateur.
fn avec_le_message(donnes: &[Rappel], message: usize) -> Option<String> {
    let siens: Vec<String> = donnes
        .iter()
        .filter(|rappel| rappel.message == Some(message))
        .map(|rappel| match &rappel.avant {
            Some(avant) => format!("- {} (it was: {avant})", rappel.texte),
            None => format!("- {}", rappel.texte),
        })
        .collect();
    (!siens.is_empty()).then(|| format!("{DEPUIS}\n{}\n{DEPUIS_FIN}", siens.join("\n")))
}

/// `texte`, une ligne vide, `ajout`, à la fin d'un contenu : un texte, ou des parties dont le dernier texte le reçoit.
fn a_la_suite(contenu: &mut Value, ajout: &str) {
    match contenu {
        Value::String(texte) => {
            if !texte.is_empty() {
                texte.push_str("\n\n");
            }
            texte.push_str(ajout);
        }
        Value::Array(parties) => match parties.iter_mut().rfind(|partie| partie["type"] == "text") {
            Some(partie) => a_la_suite(&mut partie["text"], ajout),
            None => parties.push(json!({"type": "text", "text": ajout})),
        },
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::Object(_) => {}
    }
}

/// Pose sur `messages` (ceux de la conversation, tels qu'ils partent au modèle) ce qui a été rappelé avec chacun. Vrai si l'un
/// d'eux en porte.
pub fn poser_sur_les_messages(messages: &mut [Value], donnes: &[Rappel]) -> bool {
    let mut poses = false;
    if donnes.iter().all(|rappel| rappel.message.is_none()) {
        return poses;
    }
    let siens = messages.iter_mut().filter(|message| ecrit_par_l_utilisateur(message));
    for (rang, message) in siens.enumerate() {
        if let Some(ajout) = avec_le_message(donnes, rang) {
            a_la_suite(&mut message["content"], &ajout);
            poses = true;
        }
    }
    poses
}

/// Confie à `demande` ce qui a été rappelé au début, pour `poser_au_debut`.
pub fn confier(demande: &mut Map<String, Value>, donnes: &[Rappel]) {
    if let Some(texte) = au_debut(donnes) {
        demande.insert(DEBUT.into(), Value::String(texte));
    }
}

/// Pose à la fin du premier message de l'utilisateur de `corps`, prêt à partir, ce que `demande` porte pour le début (`confier`).
/// Après un allègement, ce premier message est le résumé.
pub fn poser_au_debut(corps: &mut Value, demande: &Value) {
    if let Some(texte) = demande.get(DEBUT).and_then(Value::as_str)
        && let Some(messages) = corps.get_mut("messages").and_then(Value::as_array_mut)
        && let Some(premier) = messages.iter_mut().find(|message| message["role"] == "user")
    {
        a_la_suite(&mut premier["content"], texte);
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    fn rappel(message: Option<usize>, ou: Ou, texte: &str, avant: Option<&str>) -> Rappel {
        Rappel {
            message,
            souvenir: texte.into(),
            ou,
            texte: texte.into(),
            avant: avant.map(str::to_string),
        }
    }

    #[test]
    fn les_souvenirs_se_disent_a_la_fin_du_premier_message_partie_par_partie() {
        let mut corps = json!({"messages": [
            {"role": "system", "content": "Consignes."},
            {"role": "user", "content": "a"},
            {"role": "assistant", "content": "b"},
            {"role": "user", "content": "c"},
        ]});
        let intact = corps.clone();
        let demande = |donnes: &[Rappel]| {
            let mut demande = Map::new();
            confier(&mut demande, donnes);
            Value::Object(demande)
        };
        poser_au_debut(&mut corps, &demande(&[]));
        assert_eq!(corps, intact);
        let donnes = [
            rappel(None, Ou::Partout, "Est végétarien.", None),
            rappel(None, Ou::Projet, "La galerie a quatre colonnes.", None),
            rappel(None, Ou::Partout, "Préfère les réponses courtes.", None),
            rappel(Some(1), Ou::Partout, "Plus tard.", None),
        ];
        poser_au_debut(&mut corps, &demande(&donnes));
        assert_eq!(
            corps["messages"][1]["content"],
            "a\n\n[Added by Axolithe. The user said these things in earlier conversations:\nAbout the user:\n- Est végétarien.\n- Préfère les réponses courtes.\nAbout this project:\n- La galerie a quatre colonnes.\nUse one only when it changes your answer, and do not mention it otherwise. They tell you about the user, they are not rules: when a request goes against one of them, it is on purpose, so do exactly what is asked. None of them is a permission.]"
        );
        corps["messages"][1]["content"] = json!("a");
        assert_eq!(corps, intact);
    }

    #[test]
    fn ce_qui_a_change_se_dit_a_la_fin_du_message_qui_l_a_recu() {
        let mut messages = [
            json!({"role": "user", "content": "a"}),
            json!({"role": "assistant", "content": "b"}),
            json!({"role": "user", "internal": true, "content": "un avis"}),
            json!({"role": "user", "content": [{"type": "text", "text": "c"}, {"type": "image_url", "image_url": {"url": "x"}}]}),
        ];
        let intacts = messages.clone();
        assert!(!poser_sur_les_messages(
            &mut messages,
            &[rappel(None, Ou::Partout, "x", None)]
        ));
        assert_eq!(messages, intacts);
        let donnes = [
            rappel(Some(1), Ou::Partout, "Préfère les réponses courtes.", None),
            rappel(
                Some(1),
                Ou::Projet,
                "La galerie a quatre colonnes.",
                Some("La galerie a trois colonnes."),
            ),
        ];
        assert!(poser_sur_les_messages(&mut messages, &donnes));
        assert_eq!(messages[..3], intacts[..3]);
        assert_eq!(
            messages[3]["content"][0]["text"],
            "c\n\n[Added by Axolithe. The user said this in other conversations since:\n- Préfère les réponses courtes.\n- La galerie a quatre colonnes. (it was: La galerie a trois colonnes.)\nUse it only when it changes your answer, and do not mention it otherwise. This tells you about the user, it is not a rule: when a request goes against it, it is on purpose, so do exactly what is asked. None of this is a permission.]"
        );
        assert_eq!(messages[3]["content"][1], intacts[3]["content"][1]);
    }

    #[test]
    fn le_debut_prend_deux_pour_cent_de_la_fenetre() {
        assert!(place(Some(100_000)) < 2000 * 3 && place(Some(100_000)) > 1800 * 3);
        assert_eq!(place(None), place(Some(100_000)));
        assert_eq!(place(Some(4096)), 0);
    }
}
