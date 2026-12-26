use super::*;
use serde_json::json;

#[test]
fn un_message_compte_son_texte_sa_reflexion_ses_appels_et_ses_images() {
    assert_eq!(message(&json!({"role": "user", "content": "abcdef"})), 2 + 4);
    // Les octets, pas les caractères : « é » en vaut deux.
    assert_eq!(message(&json!({"role": "user", "content": "ééé"})), 2 + 4);
    let image = json!({"role": "user", "content": [
        {"type": "text", "text": "abc"},
        {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}},
        {"type": "image_url", "image_url": {"url": "data:image/png;base64,BBBB"}},
    ]});
    // L'adresse d'une image (sa copie en base64) ne compte jamais comme du texte.
    assert_eq!(message(&image), 1 + 2 * JETONS_PAR_IMAGE + 4);
    let appel = json!({"role": "assistant", "content": "", "reasoning_content": "xyz",
        "tool_calls": [{"id": "a", "type": "function", "function": {"name": "read", "arguments": "{}"}}]});
    let appels = json!([{"id": "a", "type": "function", "function": {"name": "read", "arguments": "{}"}}]).to_string();
    assert_eq!(message(&appel), (3 + appels.len() as u64).div_ceil(3) + 4);
}

#[test]
fn une_demande_compte_ses_messages_et_ses_outils_et_son_fixe_a_part() {
    let outils = json!([{"type": "function", "function": {"name": "read"}}]);
    let charge = json!({
        "messages": [
            {"role": "system", "content": "Consignes."},
            {"role": "user", "content": "Lis le fichier."},
        ],
        "tools": outils,
    });
    let poids_outils = (outils.to_string().len() as u64).div_ceil(3);
    assert_eq!(fixe(&charge), 4 + 4 + poids_outils);
    assert_eq!(charge_de(&charge), fixe(&charge) + 5 + 4);
    // Sans message système ni outils : rien de fixe.
    assert_eq!(fixe(&json!({"messages": [{"role": "user", "content": "Bonjour"}]})), 0);
    assert_eq!(charge_de(&json!({})), 0);
}

fn charge_de(valeur: &Value) -> u64 {
    super::charge(valeur)
}
