//! La réponse du modèle : du JSON, seul ou entouré de mots, dans des ``` ou non (un service en ligne n'a pas de schéma).

use serde_json::Value;

/// Les choses qu'une réponse propose, au plus : une borne contre une liste sans fin, pas contre un message qui en dit beaucoup.
pub const MAX: usize = 8;

/// Une chose proposée, telle que le modèle l'a dite.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Propose {
    pub said: String,
    pub note: String,
    pub ou: String,
}

/// Ce que porte `champ` dans le premier objet qui l'a : ce que le modèle écrit devant peut avoir ses propres accolades.
pub fn objet_avec(texte: &str, champ: &str) -> Option<Value> {
    texte.match_indices('{').find_map(|(ici, _)| {
        let mut lus = serde_json::Deserializer::from_str(&texte[ici..]).into_iter::<Value>();
        lus.next()?.ok()?.get(champ).cloned()
    })
}

/// Ce que `texte` propose ; rien : ce n'est pas une réponse.
pub fn proposes(texte: &str) -> Option<Vec<Propose>> {
    let keep = objet_avec(texte, "keep")?;
    let liste = keep.as_array()?;
    let mot = |chose: &Value, champ: &str| {
        let dit = chose.get(champ).and_then(Value::as_str).unwrap_or_default();
        dit.trim().to_string()
    };
    let proposes = liste.iter().take(MAX).map(|chose| Propose {
        said: mot(chose, "said"),
        note: mot(chose, "note"),
        ou: mot(chose, "where"),
    });
    Some(proposes.collect())
}
