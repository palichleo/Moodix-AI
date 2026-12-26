//! Petits outils de texte partagés par les moteurs.

/// Les `longueur` premières unités UTF-16 de `texte` (le `slice` de JavaScript), sans couper un caractère.
pub fn debut(texte: &str, longueur: usize) -> String {
    let mut compte = 0;
    texte
        .chars()
        .take_while(|caractere| {
            compte += caractere.len_utf16();
            compte <= longueur
        })
        .collect()
}

/// Le texte sans ses codes de couleur de terminal (`\x1b[…m`).
pub fn sans_couleurs(texte: &str) -> String {
    let mut propre = String::with_capacity(texte.len());
    let mut reste = texte;
    while let Some(position) = reste.find("\x1b[") {
        propre.push_str(&reste[..position]);
        let apres = &reste[position + 2..];
        let fin = apres.find(|c: char| !(c.is_ascii_digit() || c == ';'));
        match fin {
            Some(fin) if apres[fin..].starts_with('m') => reste = &apres[fin + 1..],
            Some(_) | None => {
                propre.push_str("\x1b[");
                reste = apres;
            }
        }
    }
    propre.push_str(reste);
    propre
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn le_debut_compte_comme_javascript() {
        assert_eq!(debut("été", 2), "ét");
        assert_eq!(debut("a😀b", 2), "a");
        assert_eq!(debut("a😀b", 3), "a😀");
    }

    #[test]
    fn les_couleurs_partent() {
        assert_eq!(sans_couleurs("\x1b[1;32mprêt\x1b[0m."), "prêt.");
        assert_eq!(sans_couleurs("rien"), "rien");
    }
}
