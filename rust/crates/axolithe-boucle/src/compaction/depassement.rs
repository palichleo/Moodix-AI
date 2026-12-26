//! Le modèle a refusé la demande parce qu'elle ne tient pas dans sa fenêtre : llama.cpp, Claude, ChatGPT et les
//! services compatibles le disent chacun avec leurs mots, que leur refus garde (`moteur-refuse-requete`,
//! `claude-refuse`…). Reconnu, la conduite allège la conversation de force, une fois, puis réessaie.

use axolithe_core::Probleme;

/// Ce que disent les moteurs et les services d'une demande trop longue pour la fenêtre, en minuscules.
const MOTS: [&str; 8] = [
    // llama.cpp (`exceed_context_size_error`).
    "exceed_context_size",
    "exceeds the available context size",
    // OpenAI et les services compatibles (OpenRouter, Mistral…).
    "context_length_exceeded",
    "maximum context length",
    // Anthropic.
    "prompt is too long",
    // Google et d'autres.
    "exceeds the maximum number of tokens",
    "input is too long",
    "context window",
];

/// Le refus dit-il que la demande ne tient pas dans la fenêtre du modèle ?
pub fn depasse(probleme: &Probleme) -> bool {
    let dit = format!("{} {}", probleme.texte(), probleme.cause_journal().unwrap_or_default()).to_lowercase();
    MOTS.iter().any(|mots| dit.contains(mots))
}

#[cfg(test)]
mod essais {
    use super::*;
    use axolithe_core::Code;

    #[test]
    fn chaque_moteur_dit_a_sa_facon_que_la_demande_ne_tient_pas() {
        let llama = Probleme::new(Code::MoteurRefuseRequete).avec("statut", 400).avec(
            "texte",
            r#"{"error":{"code":400,"message":"the request exceeds the available context size, try increasing it","type":"exceed_context_size_error"}}"#,
        );
        assert!(depasse(&llama));
        let claude =
            Probleme::new(Code::ClaudeRefuse).avec("detail", " : prompt is too long: 210000 tokens > 200000 maximum");
        assert!(depasse(&claude));
        let openai = Probleme::new(Code::MoteurRefuseRequete).cause(
            "This model's maximum context length is 128000 tokens. However, your messages resulted in 130000 tokens.",
        );
        assert!(depasse(&openai));
    }

    #[test]
    fn un_autre_refus_n_est_pas_un_depassement() {
        let autre = Probleme::new(Code::MoteurRefuseRequete)
            .avec("statut", 500)
            .avec("texte", "Model failed to load");
        assert!(!depasse(&autre));
        assert!(!depasse(&Probleme::new(Code::ClaudeLimiteAtteinte)));
    }
}
