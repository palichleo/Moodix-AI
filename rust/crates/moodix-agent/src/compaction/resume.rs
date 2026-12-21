//! Le texte que le modèle écrit pour un résumé (niveau 4) : la consigne ajoutée à la fin de la conversation qu'il
//! vient de lire (le même début, qu'il reprend de son cache), sans réflexion, et la lecture de sa réponse. Ce que
//! Moodix recopie lui-même (les messages de l'utilisateur, le plan, les fichiers, les appels) n'est pas redemandé.
//! Une réponse vide, coupée, ou un appel d'outil à la place : pas de texte, le cadre seul sert de secours.

/// La consigne, ajoutée comme un message interne à la fin de la conversation.
pub const CONSIGNE: &str = "The context is almost full. Summarize the conversation above so that the work can continue without it. Do not call any tools: answer with the summary only, in the language of the conversation.
Use these sections and omit the empty ones:
## Goal
What the user wants now, in their own words when possible.
## Findings
Facts learned that still matter: exact paths, names, values, error messages.
## Decisions
Choices made, and why.
## Attempts and errors
What was tried and did not work, with the exact error text.
## State
What is done, what works, what is not verified yet.
## Next step
The immediate next action.
If the conversation starts with a <conversation-summary>, merge it into yours: keep what still matters, newer facts win. The user's messages, the plan, the files and the tool calls are copied separately: do not repeat them. Do not invent anything.";

/// Le texte du résumé dans la réponse du modèle ; rien quand elle est vide, coupée (`fin` = « length ») ou qu'il a
/// appelé un outil au lieu de résumer.
pub fn lire(texte: &str, appel: bool, fin: &str) -> Option<String> {
    if appel || fin == "length" {
        return None;
    }
    let mut texte = texte.trim();
    if let Some(dedans) = texte
        .strip_prefix("<summary>")
        .and_then(|t| t.strip_suffix("</summary>"))
    {
        texte = dedans.trim();
    }
    (!texte.is_empty()).then(|| texte.to_string())
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn la_reponse_du_modele_est_son_resume_sauf_vide_coupee_ou_un_appel() {
        assert_eq!(
            lire("  ## Goal\nUn phare.  ", false, "stop").as_deref(),
            Some("## Goal\nUn phare.")
        );
        assert_eq!(
            lire("<summary>\n## Goal\nX\n</summary>", false, "stop").as_deref(),
            Some("## Goal\nX")
        );
        assert_eq!(lire("   ", false, "stop"), None);
        assert_eq!(lire("## Goal\nUn ph", false, "length"), None);
        assert_eq!(lire("", true, "tool_calls"), None);
        assert_eq!(lire("## Goal\nX", true, "tool_calls"), None);
    }

    #[test]
    fn la_consigne_demande_d_abord_l_objectif_et_interdit_les_outils() {
        let objectif = CONSIGNE.find("## Goal").expect("Goal");
        for suite in [
            "## Findings",
            "## Decisions",
            "## Attempts and errors",
            "## State",
            "## Next step",
        ] {
            assert!(CONSIGNE.find(suite).expect(suite) > objectif, "{suite}");
        }
        assert!(CONSIGNE.contains("Do not call any tools"));
    }
}
