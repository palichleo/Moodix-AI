//! Ce qu'une écriture mettra dans son fichier, montré avec la demande d'accord : vous autorisez ce qui s'écrit, pas
//! un chemin seul. Il ne part jamais au modèle.

use std::ops::Range;

/// Ce que la demande en porte au plus, en caractères ; les lignes au-delà sont comptées.
pub const ECRIT_MAX: usize = 4000;

/// Les lignes à montrer (`write` : le contenu ; `edit` : « - » les lignes ôtées, « + » les ajoutées).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Ecrit {
    pub texte: String,
    /// Les lignes qui ne tiennent pas dans `texte`.
    pub reste: usize,
}

impl Ecrit {
    /// Le contenu d'un fichier écrit en entier.
    pub fn entier(contenu: &str) -> Ecrit {
        borner(contenu.lines().map(str::to_string).collect())
    }

    /// Les passages `places` de `avant` (dans l'ordre, sans se recouvrir), chacun remplacé par `remplace` : les lignes
    /// qu'ils changent, telles qu'elles sont et telles qu'elles seront. Deux passages d'une même ligne se disent
    /// ensemble ; « … » sépare les endroits.
    pub fn changement(avant: &str, places: &[Range<usize>], remplace: &str) -> Ecrit {
        let debut_de = |place: usize| avant[..place].rfind('\n').map_or(0, |rang| rang + 1);
        // La fin de la dernière ligne touchée ; un passage fini sur un retour à la ligne emporte la suivante.
        let fin_de = |place: usize| avant[place..].find('\n').map_or(avant.len(), |rang| place + rang);
        let mut endroits: Vec<(Range<usize>, Vec<&Range<usize>>)> = Vec::new();
        for place in places {
            let lignes = debut_de(place.start)..fin_de(place.end);
            match endroits.last_mut() {
                Some((endroit, siens)) if lignes.start <= endroit.end => {
                    endroit.end = endroit.end.max(lignes.end);
                    siens.push(place);
                }
                _ => endroits.push((lignes, vec![place])),
            }
        }
        let mut dites = Vec::new();
        for (endroit, siens) in endroits {
            let mut apres = String::new();
            let mut curseur = endroit.start;
            for place in siens {
                apres.push_str(&avant[curseur..place.start]);
                apres.push_str(remplace);
                curseur = place.end;
            }
            apres.push_str(&avant[curseur..endroit.end]);
            let (mut otees, mut ajoutees): (Vec<&str>, Vec<&str>) =
                (avant[endroit].lines().collect(), apres.lines().collect());
            let communes = otees.iter().zip(&ajoutees).take_while(|(x, y)| x == y).count();
            otees.drain(..communes);
            ajoutees.drain(..communes);
            let communes = otees
                .iter()
                .rev()
                .zip(ajoutees.iter().rev())
                .take_while(|(x, y)| x == y)
                .count();
            otees.truncate(otees.len() - communes);
            ajoutees.truncate(ajoutees.len() - communes);
            if !dites.is_empty() {
                dites.push("…".to_string());
            }
            dites.extend(otees.iter().map(|ligne| format!("- {ligne}")));
            dites.extend(ajoutees.iter().map(|ligne| format!("+ {ligne}")));
        }
        borner(dites)
    }
}

/// Les premières lignes qui tiennent ; une ligne trop longue à elle seule est coupée, et le dit par « … ».
fn borner(lignes: Vec<String>) -> Ecrit {
    let mut texte = String::new();
    let mut pris = 0;
    for (rang, ligne) in lignes.iter().enumerate() {
        if rang > 0 {
            if pris >= ECRIT_MAX {
                return Ecrit {
                    texte,
                    reste: lignes.len() - rang,
                };
            }
            texte.push('\n');
            pris += 1;
        }
        let longueur = ligne.chars().count();
        let place = ECRIT_MAX.saturating_sub(pris);
        if longueur > place {
            texte.extend(ligne.chars().take(place.saturating_sub(1)));
            texte.push('…');
            return Ecrit {
                texte,
                reste: lignes.len() - rang - 1,
            };
        }
        texte.push_str(ligne);
        pris += longueur;
    }
    Ecrit { texte, reste: 0 }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn un_fichier_entier_borne_et_ses_lignes_en_trop_comptees() {
        assert_eq!(Ecrit::entier("a\r\nb\n").texte, "a\nb");
        let long = "0123456789\n".repeat(1000);
        let ecrit = Ecrit::entier(&long);
        assert!(ecrit.texte.chars().count() <= ECRIT_MAX);
        assert_eq!(ecrit.texte.lines().count() + ecrit.reste, 1000);
        // Une seule ligne sans fin : coupée, jamais au-delà de la borne.
        let ligne = Ecrit::entier(&"é".repeat(10_000));
        assert_eq!((ligne.texte.chars().count(), ligne.reste), (ECRIT_MAX, 0));
        assert!(ligne.texte.ends_with('…'));
    }

    #[test]
    fn un_changement_dit_les_lignes_otees_et_ajoutees_a_chaque_endroit() {
        let avant = "un\nprix = 1\ndeux\nprix = 1; prix = 1\nfin\n";
        let places: Vec<_> = avant
            .match_indices("prix = 1")
            .map(|(rang, mot)| rang..rang + mot.len())
            .collect();
        assert_eq!(
            Ecrit::changement(avant, &places, "prix = 2").texte,
            "- prix = 1\n+ prix = 2\n…\n- prix = 1; prix = 1\n+ prix = 2; prix = 2"
        );
        // Une ligne ôtée : elle seule.
        let place = avant.find("deux\n").unwrap();
        assert_eq!(
            Ecrit::changement(avant, std::slice::from_ref(&(place..place + 5)), "").texte,
            "- deux"
        );
    }
}
