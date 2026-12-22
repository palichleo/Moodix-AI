//! Le plan d'un film lu pendant que le modèle l'écrit : chaque prise à ajouter dès qu'elle est écrite en entier, jamais
//! avant. À la fin, la réponse entière est lue comme toujours (`lecture::lire`) ; celles déjà rendues restent les
//! premières de sa liste.

use serde_json::Value;

use super::lecture::ajout_ecrit;

/// Une réponse qui s'écrit.
#[derive(Debug, Default)]
pub struct AuFil {
    texte: String,
    lus: usize,
    /// Un ajout écrit en entier ne se lit pas : rien n'est rendu après lui, la suite ne se devine pas.
    casse: bool,
}

impl AuFil {
    /// Un morceau de plus : les ajouts qu'il finit, dans l'ordre. Un ajout qui ne pose rien (sans texte ni prise) est
    /// passé, comme à la lecture entière.
    pub fn recevoir(&mut self, morceau: &str) -> Vec<Value> {
        self.texte.push_str(morceau);
        if self.casse {
            return Vec::new();
        }
        let entiers = ajouts_entiers(&self.texte);
        let mut rendus = Vec::new();
        for ecrit in &entiers[self.lus.min(entiers.len())..] {
            let Some(lu) = ajout_ecrit(ecrit, self.lus) else {
                self.casse = true;
                break;
            };
            self.lus += 1;
            rendus.extend(lu);
        }
        rendus
    }

    /// Tout ce que le modèle a écrit.
    pub fn texte(&self) -> &str {
        &self.texte
    }
}

/// Les objets écrits en entier de la liste `add` du plan. Une accolade d'une phrase d'avant le plan n'ouvre rien : la
/// suivante est essayée.
fn ajouts_entiers(texte: &str) -> Vec<&str> {
    texte
        .match_indices('{')
        .map(|(ici, _)| ici)
        .find_map(|ouvre| liste_depuis(texte, ouvre))
        .unwrap_or_default()
}

/// Ceux de la première liste `add` ouverte depuis cette accolade ; rien quand il n'y en a pas (encore).
fn liste_depuis(texte: &str, ouvre: usize) -> Option<Vec<&str>> {
    let octets = texte.as_bytes();
    let mut pile: Vec<u8> = Vec::new();
    let mut cle = "";
    // La liste `add` : sa profondeur, une fois ouverte ; et où son ajout en cours commence.
    let mut liste: Option<usize> = None;
    let mut commence = 0;
    let mut trouves = Vec::new();
    let mut ici = ouvre;
    while ici < octets.len() {
        match octets[ici] {
            b'"' => {
                let debut = ici + 1;
                ici = debut;
                while ici < octets.len() && octets[ici] != b'"' {
                    ici += if octets[ici] == b'\\' { 2 } else { 1 };
                }
                if ici >= octets.len() {
                    break;
                }
                cle = &texte[debut..ici];
            }
            ouvrante @ (b'{' | b'[') => {
                if liste.is_none() && ouvrante == b'[' && cle == "add" && pile.last() == Some(&b'{') {
                    liste = Some(pile.len() + 1);
                } else if liste == Some(pile.len()) && ouvrante == b'{' {
                    commence = ici;
                }
                pile.push(ouvrante);
            }
            fermante @ (b'}' | b']') => {
                let attendue = if fermante == b'}' { b'{' } else { b'[' };
                if pile.pop() != Some(attendue) {
                    break;
                }
                match liste {
                    Some(profondeur) if pile.len() == profondeur && fermante == b'}' => {
                        trouves.push(&texte[commence..=ici]);
                    }
                    Some(profondeur) if pile.len() < profondeur => return Some(trouves),
                    Some(_) | None => {}
                }
                if pile.is_empty() {
                    break;
                }
            }
            _ => {}
        }
        ici += 1;
    }
    liste.map(|_| trouves)
}

#[cfg(test)]
mod essais {
    use serde_json::json;

    use super::*;

    const REPONSE: &str = r#"Voici { le plan } :
```json
{"say": "Un film [court].", "add": [
  {"text": "Un phare, \"la nuit\" {dehors}.", "seconds": 6},
  {"text": "La mer.", "link": "suite", "seconds": 4,},
  {"seconds": 3},
  {"text": "Le jour."}
], "fill": [{"block": 1, "text": "Non."}]}
```"#;

    #[test]
    fn un_plan_n_est_rendu_qu_ecrit_en_entier() {
        let mut fil = AuFil::default();
        let mut vus = Vec::new();
        for (ici, lettre) in REPONSE.char_indices() {
            for ajout in fil.recevoir(&lettre.to_string()) {
                assert!(REPONSE[..=ici].ends_with('}'));
                vus.push(ajout);
            }
        }
        let textes: Vec<&Value> = vus.iter().map(|a| &a["text"]).collect();
        assert_eq!(textes, ["Un phare, \"la nuit\" {dehors}.", "La mer.", "Le jour."]);
        assert_eq!((&vus[0]["seconds"], &vus[1]["link"]), (&json!(6), &json!("suite")));
        // Les mêmes que la réponse lue entière.
        let entier = crate::passages::arrangeur::lecture::lire(&json!(fil.texte())).unwrap();
        assert_eq!(entier.plan["add"], json!(vus));
    }

    #[test]
    fn coupee_ou_mal_formee_ce_qui_etait_entier_reste_et_rien_apres() {
        let mut fil = AuFil::default();
        let coupee = r#"{"add": [{"text": "Un."}, {"text": "Deux, cou"#;
        assert_eq!(fil.recevoir(coupee).len(), 1);
        assert!(crate::passages::arrangeur::lecture::lire(&json!(fil.texte())).is_err());
        let mut fil = AuFil::default();
        let mal = r#"{"add": [{"text": "Un."}, {"text": oups}, {"text": "Trois."}]}"#;
        assert_eq!(fil.recevoir(mal).len(), 1);
        assert!(fil.recevoir(" ").is_empty());
    }

    #[test]
    fn sans_liste_rien() {
        let mut fil = AuFil::default();
        assert!(fil.recevoir(r#"{"say": "add"} [1] {"add"#).is_empty());
        assert!(fil.recevoir("\": \"non\"}").is_empty());
    }
}
