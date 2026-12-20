//! Un motif de nom avec `**`, `*`, `?`, `[abc]` et `{a,b}` (Agentix, `search/pattern.rs`). Sans `/`, il s'applique
//! au nom du fichier à toute profondeur, comme `--glob` de ripgrep.

use regex::{Regex, RegexBuilder};

use crate::outil::Echec;

pub(super) struct Motif {
    expression: Regex,
    ancre: bool,
}

fn expression(motif: &str) -> Result<String, Echec> {
    let caracteres: Vec<char> = motif.chars().collect();
    let mut source = String::from("^");
    let mut accolades = 0;
    let mut i = 0;
    while i < caracteres.len() {
        match caracteres[i] {
            '*' if caracteres.get(i + 1) == Some(&'*') => {
                i += 1;
                if caracteres.get(i + 1) == Some(&'/') {
                    i += 1;
                    source.push_str("(?:.*/)?");
                } else {
                    source.push_str(".*");
                }
            }
            '*' => source.push_str("[^/]*"),
            '?' => source.push_str("[^/]"),
            '{' => {
                accolades += 1;
                source.push_str("(?:");
            }
            '}' if accolades > 0 => {
                accolades -= 1;
                source.push(')');
            }
            ',' if accolades > 0 => source.push('|'),
            '[' => match caracteres[i + 1..].iter().skip(1).position(|c| *c == ']') {
                Some(longueur) => {
                    let corps: String = caracteres[i + 1..i + 2 + longueur].iter().collect();
                    let contraire = corps.strip_prefix('!').map(|reste| format!("^{reste}"));
                    source.push_str(&format!("[{}]", contraire.unwrap_or(corps).replace('\\', "\\\\")));
                    i += longueur + 2;
                }
                None => source.push_str("\\["),
            },
            autre => source.push_str(&regex::escape(&autre.to_string())),
        }
        i += 1;
    }
    if accolades > 0 {
        return Err(Echec(format!("Invalid glob pattern (unclosed brace): {motif}")));
    }
    source.push('$');
    Ok(source)
}

impl Motif {
    pub(super) fn new(motif: &str, ancre: bool) -> Result<Self, Echec> {
        let expression = RegexBuilder::new(&expression(motif)?)
            .case_insensitive(cfg!(windows))
            .build()
            .map_err(|_| Echec(format!("Invalid glob pattern: {motif}")))?;
        Ok(Self { expression, ancre })
    }

    /// Tel qu'un modèle l'écrit : les `\` et un `./` de tête sont tolérés.
    pub(super) fn saisi(motif: &str) -> Result<Self, Echec> {
        let normalise = motif.replace('\\', "/");
        let normalise = normalise.strip_prefix("./").unwrap_or(&normalise);
        Self::new(normalise, normalise.contains('/'))
    }

    pub(super) fn correspond(&self, chemin: &str) -> bool {
        let sujet = if self.ancre {
            chemin
        } else {
            chemin.rsplit('/').next().unwrap_or(chemin)
        };
        self.expression.is_match(sujet)
    }
}
