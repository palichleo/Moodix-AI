//! Une page HTML lue balise par balise, chacune à sa place dans le texte : pour marquer ses lignes ou y mettre un fichier voisin
//! sans toucher au reste.

use std::borrow::Cow;
use std::ops::Range;

/// Les balises dont le contenu n'est pas du HTML.
const TEXTE_BRUT: [&str; 9] = [
    "script", "style", "textarea", "title", "noscript", "iframe", "xmp", "noembed", "noframes",
];

/// Une balise ouvrante.
#[derive(Debug, Clone)]
pub struct Balise<'a> {
    html: &'a str,
    /// La place de son `<`.
    pub debut: usize,
    /// La place juste après son nom.
    pub apres_le_nom: usize,
    /// La place juste après son `>`.
    pub fin: usize,
    /// Son contenu, quand ce n'est pas du HTML (un script, un style) ; vide sinon.
    pub contenu: Range<usize>,
}

/// Un attribut : son nom, sa valeur telle qu'elle est écrite, et leurs places.
#[derive(Debug, Clone)]
pub struct Attribut<'a> {
    pub nom: &'a str,
    pub valeur: &'a str,
    /// Tout entier, son nom compris.
    pub place: Range<usize>,
    /// Sa valeur, avec ses guillemets ; vide sans elle.
    pub place_de_la_valeur: Range<usize>,
}

impl Attribut<'_> {
    pub fn est(&self, nom: &str) -> bool {
        self.nom.eq_ignore_ascii_case(nom)
    }

    /// Sa valeur telle que le navigateur la comprend, pour ce qu'une adresse peut contenir.
    pub fn lue(&self) -> Cow<'_, str> {
        if !self.valeur.contains('&') {
            return Cow::Borrowed(self.valeur);
        }
        let mut lue = self.valeur.to_owned();
        for (ecrit, vrai) in [
            ("&quot;", "\""),
            ("&#34;", "\""),
            ("&apos;", "'"),
            ("&#39;", "'"),
            ("&amp;", "&"),
        ] {
            lue = lue.replace(ecrit, vrai);
        }
        Cow::Owned(lue)
    }
}

impl<'a> Balise<'a> {
    pub fn nom(&self) -> &'a str {
        &self.html[self.debut + 1..self.apres_le_nom]
    }

    pub fn attributs(&self) -> Vec<Attribut<'a>> {
        let octets = self.html.as_bytes();
        let borne = self.fin - usize::from(self.html[..self.fin].ends_with('>'));
        let passer = |mut ici: usize, garde: fn(&u8) -> bool| {
            while ici < borne && garde(&octets[ici]) {
                ici += 1;
            }
            ici
        };
        let mut attributs = Vec::new();
        let mut ici = self.apres_le_nom;
        loop {
            ici = passer(ici, |octet| octet.is_ascii_whitespace() || *octet == b'/');
            if ici >= borne {
                return attributs;
            }
            let debut = ici;
            // (Un `=` en tête fait partie du nom.)
            ici = passer(ici + usize::from(octets[ici] == b'='), |octet| {
                !octet.is_ascii_whitespace() && !matches!(octet, b'/' | b'=')
            });
            let nom = &self.html[debut..ici];
            let apres = passer(ici, u8::is_ascii_whitespace);
            let (mut valeur, mut place_de_la_valeur) = ("", ici..ici);
            if octets.get(apres) == Some(&b'=') && apres < borne {
                let ouvre = passer(apres + 1, u8::is_ascii_whitespace);
                let ferme = match octets.get(ouvre) {
                    Some(b'"') if ouvre < borne => Some(passer(ouvre + 1, |octet| *octet != b'"')),
                    Some(b'\'') if ouvre < borne => Some(passer(ouvre + 1, |octet| *octet != b'\'')),
                    _ => None,
                };
                (valeur, ici) = match ferme {
                    Some(ferme) => (&self.html[ouvre + 1..ferme], (ferme + 1).min(borne)),
                    None => {
                        let fin = passer(ouvre, |octet| !octet.is_ascii_whitespace());
                        (&self.html[ouvre..fin], fin)
                    }
                };
                place_de_la_valeur = ouvre..ici;
            }
            attributs.push(Attribut {
                nom,
                valeur,
                place: debut..ici,
                place_de_la_valeur,
            });
        }
    }
}

/// Les balises ouvrantes de `html`, dans l'ordre ; rien de ce qui est dans un commentaire, un script ou un style.
pub fn balises(html: &str) -> impl Iterator<Item = Balise<'_>> {
    let octets = html.as_bytes();
    let mut ici = 0;
    std::iter::from_fn(move || {
        loop {
            let debut = ici + html[ici..].find('<')?;
            let reste = &html[debut..];
            if reste.starts_with("<!--") {
                ici = reste[2..].find("-->").map_or(html.len(), |fin| debut + 2 + fin + 3);
                continue;
            }
            if !octets.get(debut + 1).is_some_and(u8::is_ascii_alphabetic) {
                ici = debut + 1;
                continue;
            }
            let nom = &reste[1..];
            let nom = &nom[..nom
                .find(|c: char| c.is_ascii_whitespace() || c == '/' || c == '>')
                .unwrap_or(nom.len())];
            let apres_le_nom = debut + 1 + nom.len();
            let fin = fin_de_la_balise(octets, apres_le_nom);
            let brut = TEXTE_BRUT.iter().any(|brute| brute.eq_ignore_ascii_case(nom));
            let contenu = fin..if brut {
                fermeture(octets, fin, nom.as_bytes())
            } else {
                fin
            };
            ici = contenu.end;
            return Some(Balise {
                html,
                debut,
                apres_le_nom,
                fin,
                contenu,
            });
        }
    })
}

/// La place après le `>` qui ferme la balise ouverte, hors des valeurs entre guillemets.
fn fin_de_la_balise(octets: &[u8], mut ici: usize) -> usize {
    while let Some(octet) = octets.get(ici) {
        ici += 1;
        match octet {
            b'>' => return ici,
            b'=' => {
                while octets.get(ici).is_some_and(u8::is_ascii_whitespace) {
                    ici += 1;
                }
                if let Some(guillemet @ (b'"' | b'\'')) = octets.get(ici) {
                    ici += 1;
                    while octets.get(ici).is_some_and(|octet| octet != guillemet) {
                        ici += 1;
                    }
                    ici += 1;
                }
            }
            _ => {}
        }
    }
    octets.len()
}

/// La place de `</nom`, à partir de `ici` ; la fin sans elle.
fn fermeture(octets: &[u8], ici: usize, nom: &[u8]) -> usize {
    (ici..octets.len())
        .find(|debut| {
            octets[*debut] == b'<'
                && octets.get(debut + 1) == Some(&b'/')
                && octets
                    .get(debut + 2..debut + 2 + nom.len())
                    .is_some_and(|sien| sien.eq_ignore_ascii_case(nom))
        })
        .unwrap_or(octets.len())
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_attributs_se_lisent_a_leur_place() {
        let html = "<!-- <img src=non> --><IMG alt='x > y' src = \"a&amp;b.png\" hidden data-n=3/><script src=app.js>'<img src=non>'</script><p title=\"é";
        let vus: Vec<(String, Vec<(String, String)>)> = balises(html)
            .map(|balise| {
                let siens = balise.attributs();
                for attribut in &siens {
                    assert!(html[attribut.place.clone()].starts_with(attribut.nom));
                    assert!(html[attribut.place_de_la_valeur.clone()].contains(attribut.valeur));
                }
                let dits = siens.iter().map(|un| (un.nom.to_owned(), un.lue().into_owned()));
                (balise.nom().to_owned(), dits.collect())
            })
            .collect();
        let dits = |paires: &[(&str, &str)]| -> Vec<(String, String)> {
            paires.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect()
        };
        assert_eq!(
            vus,
            [
                (
                    "IMG".to_string(),
                    dits(&[("alt", "x > y"), ("src", "a&b.png"), ("hidden", ""), ("data-n", "3/")])
                ),
                ("script".to_string(), dits(&[("src", "app.js")])),
                ("p".to_string(), dits(&[("title", "é")])),
            ]
        );
        for casse in ["<p =", "<p ='", "<p a=", "<p a='", "<p a = ", "<p/", "<p a=é", "<p \""] {
            balises(casse).for_each(|balise| drop(balise.attributs()));
        }
    }
}
